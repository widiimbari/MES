-- Independently reviewed Engineering evidence. Never populate it from a job, a process
-- caption/code, a run, or from a different release. No grants, HTTP writer or backfill.
CREATE TABLE engineering.laser_scope_approvals (
 id bigint GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
 site_id smallint NOT NULL REFERENCES mes.sites,
 model_revision_id integer NOT NULL, route_id integer NOT NULL REFERENCES engineering.released_route_steps(route_id),
 step_id integer NOT NULL,station_id integer NOT NULL,profile_id integer NOT NULL REFERENCES engineering.station_operation_profiles,
 approval_ref text NOT NULL CHECK(length(btrim(approval_ref)) BETWEEN 1 AND 250),
 approved_by uuid NOT NULL REFERENCES mes.users, approved_at timestamptz NOT NULL,
 recorded_by name NOT NULL DEFAULT session_user, recorded_at timestamptz NOT NULL DEFAULT clock_timestamp(),
 withdrawn_at timestamptz, CHECK(withdrawn_at IS NULL OR withdrawn_at>=approved_at),
 FOREIGN KEY(route_id,model_revision_id) REFERENCES engineering.route_versions(id,model_revision_id),
 FOREIGN KEY(step_id,route_id) REFERENCES engineering.route_steps(id,route_version_id),
 FOREIGN KEY(step_id,station_id) REFERENCES engineering.step_station_bindings(route_step_id,station_id)
);
CREATE UNIQUE INDEX one_current_laser_scope ON engineering.laser_scope_approvals(site_id,model_revision_id,route_id,step_id,station_id,profile_id) WHERE withdrawn_at IS NULL;
REVOKE ALL ON engineering.laser_scope_approvals FROM PUBLIC;

CREATE FUNCTION engineering.guard_laser_scope() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
 IF TG_OP='UPDATE' THEN
  IF OLD.withdrawn_at IS NOT NULL OR NEW.withdrawn_at IS NULL OR (to_jsonb(OLD)-'withdrawn_at')<>(to_jsonb(NEW)-'withdrawn_at') THEN RAISE EXCEPTION 'LASER_APPROVAL_IMMUTABLE';END IF;
 ELSIF NOT EXISTS(SELECT FROM engineering.released_route_steps rs JOIN engineering.route_versions r ON r.id=rs.route_id AND r.status='Released'
  JOIN engineering.route_binding_state b ON b.route_step_id=NEW.step_id AND b.station_id=NEW.station_id AND b.operation_profile_id=NEW.profile_id AND b.active
  JOIN mes.stations t ON t.id=b.station_id AND t.site_id=NEW.site_id
  CROSS JOIN LATERAL jsonb_array_elements(rs.steps) s CROSS JOIN LATERAL jsonb_array_elements(s->'stations') st
  WHERE rs.route_id=NEW.route_id AND r.model_revision_id=NEW.model_revision_id AND s->'id'=to_jsonb(NEW.step_id) AND s->'enabled'='true'
    AND st->'station_id'=to_jsonb(NEW.station_id) AND st->'operation_profile_id'=to_jsonb(NEW.profile_id) AND st->'active'='true')
 THEN RAISE EXCEPTION 'RELEASED_LASER_BINDING_REQUIRED';END IF;
 RETURN NEW;
END $$;
CREATE TRIGGER laser_scope_guard BEFORE INSERT OR UPDATE ON engineering.laser_scope_approvals FOR EACH ROW EXECUTE FUNCTION engineering.guard_laser_scope();
CREATE TRIGGER prevent_delete BEFORE DELETE ON engineering.laser_scope_approvals FOR EACH ROW EXECUTE FUNCTION mes.no_data_deletion();
CREATE TRIGGER prevent_truncate BEFORE TRUNCATE ON engineering.laser_scope_approvals FOR EACH STATEMENT EXECUTE FUNCTION mes.no_data_deletion();

CREATE OR REPLACE FUNCTION production.laser_lookup(who uuid,job uuid,scan text) RETURNS jsonb LANGUAGE plpgsql STABLE AS $$
DECLARE site smallint;j production.station_job_cards;w production.station_work_orders;u production.units;step jsonb;reason text;result text:='held';
BEGIN
 SELECT site_id INTO site FROM portal.site_permissions WHERE user_id=who AND code='production.laser_station.read';IF site IS NULL THEN RAISE EXCEPTION 'ACCESS_DENIED';END IF;
 SELECT * INTO STRICT j FROM production.station_job_cards WHERE id=job AND site_id=site;SELECT * INTO STRICT w FROM production.station_work_orders WHERE id=j.order_id;
 step:=production.station_step(w,j.step_id,j.station_id,j.profile_id);
 IF w.status NOT IN ('Released','InProduction') THEN reason:='WO_NOT_ACTIVE';
 ELSIF step IS NULL THEN reason:='STEP_UNVERIFIED';
 ELSIF j.item->>'station' IS NULL OR j.profile_id IS NULL OR NOT EXISTS(SELECT FROM mes.stations WHERE id=j.station_id AND site_id=site AND active) THEN reason:='JOB_MACHINE_UNVERIFIED';
 ELSIF step->>'profile' IS NULL OR NOT EXISTS(SELECT FROM engineering.route_binding_state b WHERE b.route_step_id=j.step_id AND b.station_id=j.station_id AND b.operation_profile_id=j.profile_id AND b.active) THEN reason:='PROFILE_MISMATCH';
 ELSIF NOT EXISTS(SELECT FROM engineering.laser_scope_approvals a
  WHERE (a.site_id,a.model_revision_id,a.route_id,a.step_id,a.station_id,a.profile_id)=(site,w.model_revision_id,w.route_version_id,j.step_id,j.station_id,j.profile_id)
    AND a.approved_at<=now() AND a.withdrawn_at IS NULL) THEN reason:='LASER_SCOPE_UNVERIFIED';
 ELSIF j.plan_required AND step->>'plan' IS NULL THEN reason:='PLAN_REQUIRED';
 ELSIF scan IS NULL THEN reason:='SCAN_SERIAL';result:='awaiting_scan';
 ELSE
  SELECT * INTO u FROM production.units x WHERE x.order_id=w.id AND x.route_version_id=w.route_version_id AND x.model_revision_id=w.model_revision_id AND x.bound_serial=scan;
  IF u.id IS NULL THEN reason:='SERIAL_NOT_ALLOCATED';
  ELSIF NOT EXISTS(SELECT FROM production.serial_reservations sr JOIN production.unit_identifiers ui ON ui.unit_id=u.id AND ui.kind='METER_SN' AND ui.value=sr.serial AND ui.valid_to IS NULL WHERE sr.id=u.serial_reservation_id AND sr.order_id=w.id AND sr.serial=scan AND sr.state='Bound') THEN reason:='SERIAL_BINDING_UNVERIFIED';
  ELSIF u.status NOT IN ('Created','InProcess') OR EXISTS(SELECT FROM quality.defects d WHERE d.unit_id=u.id AND d.status<>'Closed') THEN reason:='UNIT_STATE_BLOCKED';
  ELSE reason:='SERIAL_MATCH';result:='matched';END IF;
 END IF;
 RETURN (j.item-'step_id')||jsonb_build_object('site_id',site,'step',step,'status',result,'reason',reason,'unit',CASE WHEN u.id IS NOT NULL THEN production.station_unit(u) END);
END $$;
