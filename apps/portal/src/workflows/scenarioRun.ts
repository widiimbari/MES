import {
  deliveriesPath, materialReleasePath, ngPath, oqcPath, packingListPath, productionReceiptPath,
  productionReportPath, productionStartPath, receiptsPath, repairReviewPath, repairStationPath, testStationPath,
} from "../factoryModules";
import { isOpen, moveNgCase, type CaseAction, type NgCase } from "./ngCaseFlow";

export const example = {
  receipt: "IN-E2E-001", material: "PCB-METER-01", lot: "LOT-E2E-OK", heldLot: "LOT-E2E-HOLD",
  model: "HXE12CP", bom: "BOM-E2E-R1", route: "ROUTE-E2E-R1", wo: "WO-E2E-001", mr: "MR-E2E-001",
  packing: "PL-E2E-001", box: "BOX-E2E-01", pallet: "PAL-E2E-01", shipment: "SJ-E2E-001",
  units: [
    { barcode: "BC-E2E-001", serial: "SN-E2E-001" },
    { barcode: "BC-E2E-002", serial: "SN-E2E-002" },
  ],
};

export const stages = {
  incoming: { path: receiptsPath, label: "Incoming & IQC" },
  wo: { path: "planning/work-orders/create", label: "Buat WO" },
  mr: { path: "planning/work-orders/daily-mr", label: "MR Harian" },
  release: { path: materialReleasePath, label: "Material Release" },
  receipt: { path: productionReceiptPath, label: "Terima Material (MR)" },
  start: { path: productionStartPath, label: "Mulai Produksi" },
  test: { path: testStationPath, label: "Uji pertama" },
  ng: { path: ngPath, label: "Unit NG" },
  repair: { path: repairStationPath, label: "Repair Station" },
  review: { path: repairReviewPath, label: "Verifikasi perbaikan" },
  retest: { path: testStationPath, label: "Retest" },
  packing: { path: packingListPath, label: "Packing list" },
  oqc: { path: oqcPath, label: "Barang Jadi (OQC)" },
  shipment: { path: deliveriesPath, label: "Pengiriman barang jadi" },
  report: { path: productionReportPath, label: "Laporan demo" },
  trace: { path: "trace", label: "Telusuri unit" },
} as const;
export type Stage = keyof typeof stages;
export const stageOrder = Object.keys(stages) as Stage[];

export function demoUrl(stage: Stage, barcode = "") {
  const search = new URLSearchParams({ demo: "alur" });
  if (stage === "retest") search.set("phase", "retest");
  if (barcode) search.set("barcode", barcode);
  return `#${stages[stage].path}?${search}`;
}

export function demoStage(path: string, phase: string | null = null) {
  if (path === testStationPath && phase === "retest") return "retest" as const;
  return stageOrder.find(stage => stages[stage].path === path);
}

const target = example.units.length;
const commands = [
  { stage: "incoming", label: "Simpan hitung fisik", quantity: target + 1 },
  { stage: "incoming", label: "Simpan hasil IQC" },
  { stage: "wo", label: "Buat WO dan alokasikan identitas" },
  { stage: "mr", label: "Ajukan MR untuk produksi harian" },
  { stage: "release", label: "Keluarkan lot untuk MR" },
  { stage: "receipt", label: "Konfirmasi jumlah diterima", quantity: target },
  { stage: "start", label: "Mulai WO pada lini contoh" },
  { stage: "test", label: "Catat hasil uji pertama" },
  { stage: "repair", label: "Mulai perbaikan", caseAction: "start", note: "Periksa konektor komunikasi." },
  { stage: "repair", label: "Ajukan hasil perbaikan", caseAction: "handover", note: "Konektor dipasang ulang." },
  { stage: "review", label: "Setujui retest", caseAction: "approve", note: "Quality menyetujui uji ulang komunikasi." },
  { stage: "retest", label: "Catat retest PASS", caseAction: "pass", note: "Pemeriksaan komunikasi ulang lulus." },
  { stage: "packing", label: "Simpan packing list" },
  { stage: "oqc", label: "Catat OQC PASS" },
  { stage: "shipment", label: "Konfirmasi pengiriman", quantity: target },
] as const satisfies readonly { stage: Stage; label: string; quantity?: number; caseAction?: CaseAction; note?: string }[];

type Command = (typeof commands)[number];
type CommandLabel = Command["label"];
export type DemoState = { count: number; ng?: NgCase };
export const emptyDemo: DemoState = { count: 0 };

export function expectedCommand(state: DemoState): Command | undefined {
  return commands[state.count];
}

export function stageComplete(state: DemoState, stage: Stage) {
  const steps = commands.filter(command => command.stage === stage);
  return steps.length > 0 && steps.every(command => commands.indexOf(command) < state.count);
}

export function scenarioStatus(state: DemoState) {
  const tested = stageComplete(state, "test") ? target : 0;
  const retested = state.ng?.status === "released";
  const firstPass = tested ? target - 1 : 0;
  return {
    target, tested, firstPass, retested, openNg: state.ng && isOpen(state.ng) ? 1 : 0,
    output: firstPass + Number(retested),
    counted: expectedCommand(state)?.label === "Simpan hasil IQC" || stageComplete(state, "incoming"),
    available: stageComplete(state, "incoming") && !stageComplete(state, "release") ? target : 0,
    held: stageComplete(state, "incoming") ? 1 : 0,
    released: stageComplete(state, "release") ? target : 0,
    received: stageComplete(state, "receipt") ? target : 0,
    packed: stageComplete(state, "packing") ? target : 0,
    shipped: stageComplete(state, "shipment") ? target : 0,
  };
}

export function advanceDemo(state: DemoState, label: CommandLabel, quantity?: number): DemoState {
  const command = expectedCommand(state);
  if (!command || command.label !== label) throw Error("Tahap sebelumnya belum lengkap.");
  if ("quantity" in command && quantity !== command.quantity) throw Error("Jumlah fisik harus sesuai dengan skenario ini.");

  let ng = state.ng;
  if (command.stage === "test") {
    ng = {
      barcode: example.units[1].barcode, wo: example.wo, station: "Functional Unit", status: "hold",
      defect: "Status komunikasi tidak sesuai",
      events: [{ actor: "Test Station", label: "Uji pertama NG · Hold", note: "Pemeriksaan status komunikasi gagal.", time: new Date().toISOString() }],
    };
  }
  if ("caseAction" in command) {
    if (!ng) throw Error("Tahap sebelumnya belum lengkap.");
    ng = moveNgCase(ng, command.caseAction, command.note);
  }
  if (command.stage === "packing" && (!ng || ng.status !== "released")) throw Error("Packing ditahan sampai unit lulus retest.");
  return { count: state.count + 1, ng };
}

export function restoreDemo(raw: string | null): DemoState {
  if (!raw) return emptyDemo;
  try {
    const { count, ng } = JSON.parse(raw) as DemoState;
    if (!Number.isInteger(count) || count < 0 || count > commands.length) return emptyDemo;
    // Validate the saved case against the completed commands before allowing further actions.
    let expected = emptyDemo;
    for (const command of commands.slice(0, count)) {
      expected = advanceDemo(expected, command.label, "quantity" in command ? command.quantity : undefined);
    }
    if (expected.ng?.status !== ng?.status || expected.ng?.events.length !== ng?.events.length) return emptyDemo;
    return { count, ng };
  } catch {
    return emptyDemo;
  }
}
