use serde::{Deserialize, Serialize};

#[derive(Serialize, Deserialize)]
#[serde(deny_unknown_fields)]
pub struct Ratings {
    #[serde(default, skip_serializing_if = "String::is_empty")]
    pln_code: String,
    #[serde(default, skip_serializing_if = "String::is_empty")]
    extra_code_prefix: String,
    #[serde(default, skip_serializing_if = "String::is_empty")]
    voltage_range: String,
    standard: String,
    wiring: String,
    connection: String,
    voltage_ln_v: Option<f64>,
    voltage_ll_v: Option<f64>,
    base_current_a: f64,
    max_current_a: f64,
    starting_current_a: Option<f64>,
    frequency_hz: f64,
    active_class: String,
    pulse_per_kwh: f64,
    #[serde(default)]
    brand: String,
    #[serde(default)]
    factory: String,
    #[serde(default)]
    certificate: String,
    #[serde(default)]
    reactive_class: String,
    pulse_per_kvarh: Option<f64>,
    sensors: Option<u16>,
    relays: Option<u16>,
    #[serde(default)]
    sensor_type: String,
    #[serde(default)]
    installation: String,
    #[serde(default)]
    ip_rating: String,
    #[serde(default)]
    insulation: String,
    voltage_circuit_w: Option<f64>,
    voltage_circuit_va: Option<f64>,
    current_circuit_va: Option<f64>,
    #[serde(default)]
    krn: String,
    #[serde(default)]
    sgc: String,
}

impl Ratings {
    /// Trim code and enum inputs before their field-specific format checks.
    pub fn trim_model_codes(&mut self) {
        for value in [&mut self.pln_code, &mut self.extra_code_prefix, &mut self.wiring,
                      &mut self.connection, &mut self.sgc] {
            let trimmed = value.trim_matches(|c: char| {
                (c.is_whitespace() && c != '\u{0085}') || c == '\u{feff}'
            });
            if !trimmed.is_empty() && trimmed.len() != value.len() {
                *value = trimmed.to_owned();
            }
        }
    }

    pub fn check(&self, phases: i64, profile: &str) -> Result<(), &'static str> {
        if self.pln_code.chars().count() > 55 || self.extra_code_prefix.chars().count() > 50
            || self.pln_code.chars().any(char::is_whitespace) || self.extra_code_prefix.chars().any(char::is_whitespace)
            || self.pln_code == "-" || self.extra_code_prefix == "-" {
            return Err("Periksa kode PLN dan prefiks ekspor.");
        }
        let reference: String = self
            .standard
            .chars()
            .filter(|c| !c.is_whitespace())
            .collect();
        if reference.eq_ignore_ascii_case("SPLND3.009-1:2020")
            && (phases != 1 || profile != "STS" || self.connection != "DIRECT")
        {
            return Err("SPLN D3.009-1:2020 berlaku untuk meter prabayar STS satu fase dengan sambungan langsung");
        }
        let wiring_ok = match (phases, self.wiring.as_str()) {
            (1, "1P2W") => self.voltage_ln_v.is_some() && self.voltage_ll_v.is_none(),
            (3, "3P3W") => self.voltage_ln_v.is_none() && self.voltage_ll_v.is_some(),
            (3, "3P4W") => self.voltage_ln_v.is_some() && self.voltage_ll_v.is_some(),
            _ => false,
        };
        if !wiring_ok {
            return Err("Periksa jumlah fase, pengawatan, dan tegangan L–N / L–L");
        }
        if !matches!(self.connection.as_str(), "DIRECT" | "TRANSFORMER") {
            return Err("Pilih jenis sambungan meter");
        }
        if self.standard.trim().is_empty() || self.active_class.trim().is_empty() {
            return Err("Isi acuan standar beserta edisi dan kelas ketelitian energi aktif");
        }
        if [
            &self.standard,
            &self.voltage_range,
            &self.brand,
            &self.factory,
            &self.certificate,
            &self.active_class,
            &self.reactive_class,
            &self.sensor_type,
            &self.installation,
            &self.ip_rating,
            &self.insulation,
            &self.krn,
        ]
        .iter()
        .any(|s| s.len() > 160)
        {
            return Err("Teks spesifikasi melebihi 160 byte per kolom");
        }
        if [
            self.voltage_ln_v,
            self.voltage_ll_v,
            Some(self.base_current_a),
            Some(self.max_current_a),
            self.starting_current_a,
            Some(self.frequency_hz),
            Some(self.pulse_per_kwh),
            self.pulse_per_kvarh,
            self.voltage_circuit_w,
            self.voltage_circuit_va,
            self.current_circuit_va,
        ]
        .into_iter()
        .flatten()
        .any(|x| !x.is_finite() || x <= 0.0)
        {
            return Err("Besaran listrik dan konstanta pulsa harus lebih besar dari nol");
        }
        if self.max_current_a < self.base_current_a
            || self
                .starting_current_a
                .is_some_and(|v| v > self.base_current_a)
        {
            return Err("Urutan arus harus memenuhi arus mula ≤ arus dasar ≤ arus maksimum");
        }
        if profile != "STS" && (!self.sgc.is_empty() || !self.krn.is_empty()) {
            return Err("SGC dan versi KRN hanya berlaku untuk meter STS");
        }
        if !self.sgc.is_empty()
            && (self.sgc.len() != 6 || !self.sgc.bytes().all(|c| c.is_ascii_digit()))
        {
            return Err("SGC harus terdiri dari enam digit");
        }
        Ok(())
    }
}
