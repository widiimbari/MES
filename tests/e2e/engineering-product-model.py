"""Verify master-model HTTP commands and WO reads on an isolated, migrated modelqa DB.

Launch mes-core with MES_LOCAL_ACTOR=qa-product-model. PGHOST, PGPORT and
PGDATABASE must point to that private database; psql must be on PATH.
Pass --pcb-only after the origin to run just the create and PCB edit checks.
"""
import json
import os
import subprocess
import sys
from urllib.error import HTTPError
from urllib.parse import urlencode, urlsplit
from urllib.request import Request, urlopen
from uuid import uuid4


def main():
    origin = sys.argv[1]
    address = urlsplit(origin)
    assert address.hostname == "127.0.0.1" and address.port not in (None, 47131, 47140)
    assert os.environ["PGDATABASE"] == "modelqa" and os.environ["PGHOST"] == "127.0.0.1"
    assert int(os.environ["PGPORT"]) not in (5432, 47141)

    def sql(statement):
        return subprocess.check_output(["psql", "-XqAt", "-v", "ON_ERROR_STOP=1", "-c", statement],
                                       text=True, encoding="utf-8").strip()

    def api(path, body=None, status=200, key=None):
        request = Request(origin + "/api/v1/" + path,
                          data=None if body is None else json.dumps(body).encode(),
                          headers={"Content-Type": "application/json", "Idempotency-Key": key or str(uuid4())})
        try:
            response = urlopen(request, timeout=10)
        except HTTPError as exc:
            response = exc
        with response:
            raw = response.read().decode()
            assert response.status == status, (path, response.status, raw, status)
            return json.loads(raw) if raw and response.headers.get_content_type() == "application/json" else raw

    serial = uuid4().hex[:10]
    code = "QA-M-" + serial
    def detail(revision):
        return api(f"engineering/meters/{revision}")

    def master(record):
        return tuple(record[k] for k in ("name", "english_name", "category_code", "pcb"))

    def ledger(key):
        return sql(f"SELECT (SELECT count(*) FROM mes.command_receipts WHERE request_key='{key}'),"
                   f"(SELECT count(*) FROM mes.audit_events WHERE correlation_id='{key}')")

    categories = api("engineering/product-categories")
    assert [c["code"] for c in categories] == [str(i) for i in range(210001, 210010)]
    assert all(set(c) == {"code", "name"} and c["name"].strip() for c in categories)
    assert next(c["name"] for c in categories if c["code"] == "210003") == "Terminal"
    print("PASS nine group-2100 choices 210001..210009")

    # The actor is exclusively for this test DB. Its grant is removed even when an assertion fails.
    actor = "qa-product-model"
    sql(f"INSERT INTO mes.users(login_name,display_name) VALUES ('{actor}','Private model QA') "
        "ON CONFLICT(login_name) DO NOTHING")
    role = int(sql(f"INSERT INTO mes.roles(code,name) VALUES ('QA-{serial}','Private model fixture') RETURNING id"))
    sql(f"INSERT INTO mes.portal_role_grants SELECT id,{role} FROM mes.users WHERE login_name='{actor}'")
    try:
        create = dict(code=code, model="Meter lokal", family="DCU", specification="", english_name="Meter name",
                      category_code="210003", pcb="0002")
        key = str(uuid4())
        api("engineering/meters", create, 403, key)
        assert ledger(key) == "0|0"
        sql(f"INSERT INTO mes.role_permissions SELECT {role},id FROM mes.permissions WHERE code IN "
            "('engineering.create','engineering.edit','engineering.release','planning.create')")

        for field in ("model", "english_name", "category_code", "pcb"):
            invalid = dict(create)
            del invalid[field]
            api("engineering/meters", invalid, 422, key)
        for field, value in (("model", "   "), ("model", "本"*501), ("english_name", "名"*501), ("pcb", "板"*201),
                             ("code", "A"*51), ("english_name", " \t"), ("pcb", ""), ("pcb", " \t"),
                             ("category_code", "210099"), ("category_code", "Terminal"),
                             ("pcb", 2), ("category_code", 210003)):
            api("engineering/meters", dict(create, **{field: value}), 422, key)
        assert ledger(key) == "0|0"
        revision = api("engineering/meters", create, key=key)["id"]
        assert api("engineering/meters", create, key=key) == {"id": revision}
        assert ledger(key) == "1|1"
        api("engineering/meters", create, 409)
        current = detail(revision)
        first = ("Meter lokal", "Meter name", "210003", "0002")
        assert master(current) == first and current["code"] == code
        assert master(api("engineering/meter-types/" + code)) == first
        print("PASS denied 403, invalid/missing/oversized 422, duplicate 409 and one idempotent create; PCB 0002")

        # Seed representations found in revisions saved before PCB was required.
        for index, source_pcb in enumerate((None, "", "  ", "0002")):
            legacy_code = f"QA-PCB-{serial}-{index}"
            metadata = {"name": "Legacy PCB"}
            if source_pcb is not None:
                metadata["pcb"] = source_pcb
            spec = json.dumps({"_product_master": metadata})
            legacy_id = int(sql("WITH m AS (INSERT INTO engineering.product_models(code,name,family) "
                                f"VALUES ('{legacy_code}','Legacy PCB','DCU') RETURNING id) "
                                "INSERT INTO engineering.model_revisions(model_id,revision,specification) "
                                f"SELECT id,1,'{spec}'::jsonb FROM m RETURNING id"))
            before = detail(legacy_id)
            edit = dict(code=legacy_code, model=before["name"], family="DCU", base=legacy_id, previous=before["spec"],
                        specification="Edit without changing PCB")
            for blank in ("", " ", "  "):
                if blank == source_pcb:
                    continue
                rejected = str(uuid4())
                api("engineering/meters", dict(edit, pcb=blank), 422, rejected)
                assert ledger(rejected) == "0|0" and detail(legacy_id) == before

            assert api("engineering/meters", edit)["id"] == legacy_id
            saved = detail(legacy_id)
            assert saved["pcb"] == source_pcb
            saved_master = saved["spec"]["_product_master"]
            assert ("pcb" in saved_master) == (source_pcb is not None)
            if source_pcb is not None:
                assert saved_master["pcb"] == source_pcb
                explicit = dict(edit, previous=saved["spec"], pcb=source_pcb)
                assert api("engineering/meters", explicit)["id"] == legacy_id
                assert detail(legacy_id)["spec"]["_product_master"]["pcb"] == source_pcb
        print("PASS PCB edit via HTTP: absent key stays absent, new blanks rejected, exact legacy blanks and 0002 retained")
        if "--pcb-only" in sys.argv[2:]:
            return

        edge = dict(create, code="Q" + serial + "A"*39, model="本"*500, english_name="名"*500, pcb="板"*200)
        edge_id = api("engineering/meters", edge)["id"]
        assert master(detail(edge_id)) == (edge["model"], edge["english_name"], edge["category_code"], edge["pcb"])
        automatic = dict(create)
        del automatic["code"]
        assert detail(api("engineering/meters", automatic)["id"])["code"].startswith("MDL")
        print("PASS 50-character manual code, generated code, 500-character Unicode names and 200-character PCB")

        material = "MAT-" + serial
        sql(f"INSERT INTO warehouse.materials(code,name,uom) VALUES ('{material}','Board','pcs')")
        bom = [dict(material=material, per_meter=1)]
        def release(rev):
            api(f"engineering/model-revisions/{rev}/release", dict(bom_version=detail(rev)["bom_version"], bom=bom))

        release(revision)
        # A station/route/series eligible for one synthetic released revision.
        route_code = "R-" + serial
        route = int(sql(f"INSERT INTO engineering.route_versions(model_revision_id,revision,code,content_sha256) "
                        f"VALUES ({revision},1,'{route_code}',sha256('route')) RETURNING id"))
        step = int(sql(f"INSERT INTO engineering.route_steps(route_version_id,process_id,position) "
                       f"SELECT {route},id,1 FROM engineering.process_definitions WHERE code='PRC-01' RETURNING id"))
        site = int(sql(f"INSERT INTO mes.sites(code,name) VALUES ('{code}','Site') RETURNING id"))
        line = int(sql(f"INSERT INTO mes.lines(site_id,code,name) VALUES ({site},'{code}','Line') RETURNING id"))
        station = int(sql(f"INSERT INTO mes.stations(site_id,line_id,code,name) "
                          f"VALUES ({site},{line},'{code}','Station') RETURNING id"))
        op = int(sql("INSERT INTO engineering.station_operation_profiles(code,revision,operation_mode,execution_owner,content_sha256) "
                     f"VALUES ('{code}',1,'MANUAL','AGENT_EXECUTED',sha256('station')) RETURNING id"))
        sql(f"UPDATE engineering.station_operation_profiles SET status='Released' WHERE id={op}")
        sql(f"INSERT INTO engineering.step_station_bindings VALUES ({step},{station},{op},true)")
        api("engineering/routes/edit", dict(route=route, version=0, action="release"))
        profile = int(sql("INSERT INTO engineering.serial_profiles(revision,base_width,code,family,algorithm,verification,evidence_ref,content_sha256) "
                          f"VALUES (1,6,'{code}','NON_STS','NUMERIC_RANGE','Verified','Synthetic model QA',sha256('series')) RETURNING id"))
        series = "SN-" + serial
        sql(f"UPDATE engineering.serial_profiles SET status='Released' WHERE id={profile}")
        # Other widths have a different output space, including longer demo serials.
        first_base = int(sql("SELECT greatest(coalesce((SELECT max(bound_serial::integer) FROM production.units "
                             "WHERE bound_serial ~ '^[0-9]{6}$'),0), coalesce((SELECT max(c.last_base) "
                             "FROM production.serial_counters c JOIN engineering.serial_profiles p ON p.id=c.profile_id "
                             "WHERE p.algorithm='NUMERIC_RANGE' AND p.base_width=6),0))+1"))
        sql(f"INSERT INTO production.serial_counters(profile_id,namespace,next_base,last_base) "
            f"VALUES ({profile},'{series}',{first_base},{first_base + 9})")
        sql(f"INSERT INTO engineering.identity_series(code,model_revision_id,serial_namespace,barcode_prefix,digits,next_base,last_base) "
            f"VALUES ('{series}',{revision},'{series}','{code}-',5,1,9)")
        options = api("registers/order-options?" + urlencode({"q": code}))
        assert options["total"] == 1
        assert options["items"][0]["cells"] == [code, route_code, series, revision, route, 1, 1, None, *first]
        wo = "WO-" + serial
        order = api("planning/work-orders", dict(order_no=wo, model_revision_id=revision, route_version_id=route,
                                                 identity_series=series, quantity=1))
        unit = api(f"planning/work-orders/{order['id']}/units")["items"][0]
        by_barcode = "engineering/meter-specification?" + urlencode({"barcode": unit["barcode"]})
        pinned = "engineering/meter-specification?" + urlencode({"work_order": wo})
        history = api(pinned)
        assert master(history) == first and history["id"] == revision
        assert api(by_barcode) == history

        base = dict(code=code, family="DCU", model="Lokal baru", specification="", base=revision)
        rev2 = api("engineering/meters", dict(base, previous=detail(revision)["spec"]))["id"]
        original_draft = detail(rev2)
        assert master(original_draft) == ("Lokal baru", *first[1:])
        edit = dict(base, base=rev2, previous=original_draft["spec"])
        api("engineering/meters", dict(edit, model="   "), 422)
        assert detail(rev2) == original_draft
        for field in ("pcb", "category_code"):
            api("engineering/meters", dict(edit, **{field: ""}), 422)
        previous_receipt = str(uuid4())
        new_pcb = " 00A  02 "
        api("engineering/meters", dict(edit, pcb=new_pcb, category_code="210006", english_name=""), key=previous_receipt)
        assert ledger(previous_receipt) == "1|1"
        stale = str(uuid4())
        api("engineering/meters", dict(edit, pcb="0022"), 409, stale)
        assert ledger(stale) == "0|0"
        expected = ("Lokal baru", None, "210006", new_pcb)
        assert master(detail(rev2)) == expected
        release(rev2)
        assert master(api("engineering/meter-specification?type=" + code)) == expected
        assert master(api("engineering/meter-types/" + code)) == expected
        assert api(pinned) == api(by_barcode) == history
        assert master(detail(revision)) == first
        assert api("registers/order-options?" + urlencode({"q": code})) == options
        print("PASS eligible WO cells 0..11, WO/barcode pinned; inherited fields, stale edit 409, explicit English clear, exact PCB on rev.2")

        route2 = api("engineering/routes/draft", dict(model_id=rev2, base=route))["id"]
        api("engineering/routes/edit", dict(route=route2, version=0, action="release"))
        series2 = series + "-2"
        sql(f"INSERT INTO engineering.identity_series(code,model_revision_id,serial_namespace,barcode_prefix,digits,next_base,last_base) "
            f"VALUES ('{series2}',{rev2},'{series}','{code}-R2-',5,1,9)")
        choices = api("registers/order-options?" + urlencode({"q": code}))["items"]
        choice = next(row["cells"] for row in choices if row["cells"][3] == rev2)
        assert choice[2:5] == [series2, rev2, route2] and tuple(choice[8:12]) == expected
        new_wo = wo + "-2"
        second = api("planning/work-orders", dict(order_no=new_wo, identity_series=choice[2],
                     model_revision_id=choice[3], route_version_id=choice[4], quantity=1))
        second_unit = api(f"planning/work-orders/{second['id']}/units")["items"][0]
        second_spec = api("engineering/meter-specification?" + urlencode({"work_order": new_wo}))
        assert second_spec["id"] == rev2 and master(second_spec) == expected
        assert api("engineering/meter-specification?" + urlencode({"barcode": second_unit["barcode"]})) == second_spec
        assert api(pinned) == api(by_barcode) == history
        print("PASS two WOs on separate Released revisions, series and routes; both barcodes retain their own revision identity")

        # Revisions that predate master metadata have no source for the new fields.
        legacy_code = "L" * 51 + serial
        legacy = int(sql(f"WITH m AS (INSERT INTO engineering.product_models(code,name,family) "
                         f"VALUES ('{legacy_code}','   ','DCU') RETURNING id) INSERT INTO engineering.model_revisions "
                         "(model_id,revision,specification) SELECT id,1,'{}' FROM m RETURNING id"))
        old = detail(legacy)
        assert master(old) == ("   ", None, None, None)
        release(legacy)
        old_wo = detail(legacy)
        legacy_child = api("engineering/meters", dict(code=legacy_code, model=old["name"], family="DCU", specification="edit",
                                                     base=legacy, previous=old["spec"]))["id"]
        assert master(detail(legacy_child)) == ("   ", None, None, None)
        assert detail(legacy) == old_wo
        print("PASS exact legacy code and whitespace-only name retained, unknown metadata null, source Released unchanged")

        # Two existing database identities may differ by a trailing space. Match the locked base exactly.
        spaced = code + " "
        legacy_id = int(sql(f"WITH m AS (INSERT INTO engineering.product_models(code,name,family) "
                            f"VALUES ('{spaced}','Legacy spaced','DCU') RETURNING id) INSERT INTO engineering.model_revisions "
                            "(model_id,revision,specification) SELECT id,1,'{}' FROM m RETURNING id"))
        release(legacy_id)
        frozen = detail(legacy_id)
        assert frozen["code"] == spaced
        source_edit = dict(base=legacy_id, previous=frozen["spec"], family="DCU", model="Renamed", specification="")
        api("engineering/meters", dict(create, code=spaced), 422)
        api("engineering/meters", dict(source_edit, code=code), 404)
        saved = api("engineering/meters", dict(source_edit, code=spaced))["id"]
        assert detail(saved)["code"] == spaced and master(detail(saved)) == ("Renamed", None, None, None)
        assert detail(legacy_id) == frozen and master(detail(rev2)) == expected
        print("PASS exact stored code on edit, trimmed sibling rejected, fresh spaced code rejected, legacy source unchanged")
    finally:
        sql(f"DELETE FROM mes.portal_role_grants WHERE role_id={role}")


if __name__ == "__main__":
    main()

