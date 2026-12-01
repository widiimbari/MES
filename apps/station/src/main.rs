#![windows_subsystem = "windows"]
use gpui::*;
use gpui_component::{
    Disableable, Root, Theme, ThemeMode,
    button::{Button, ButtonVariants},
    input::{Input, InputEvent, InputState},
};
use serde_json::Value;
use std::os::windows::process::CommandExt;
use std::process::Command;

fn engine(args: Vec<String>) -> Result<Value, String> {
    let path = std::env::current_exe()
        .map_err(|e| e.to_string())?
        .with_file_name("mes-engine.exe");
    let output = Command::new(path)
        .creation_flags(0x08000000)
        .args(args)
        .output()
        .map_err(|e| format!("Engine tidak dapat dibuka: {e}"))?;
    let reply: Value = serde_json::from_slice(&output.stdout)
        .map_err(|_| "Respons engine tidak terbaca".to_string())?;
    if !output.status.success() {
        return Err(reply["message"].as_str().unwrap_or("Engine gagal").into());
    }
    Ok(reply)
}
struct Station {
    scan: Entity<InputState>,
    actual: bool,
    fixture: bool,
    busy: bool,
    title: String,
    detail: String,
    tone: u32,
    _listener: Subscription,
}
impl Station {
    fn new(window: &mut Window, cx: &mut Context<Self>) -> Self {
        let scan =
            cx.new(|cx| InputState::new(window, cx).placeholder("Pindai atau ketik barcode unit"));
        let sub = cx.subscribe_in(&scan, window, |this, _, event: &InputEvent, _w, cx| {
            if matches!(event, InputEvent::PressEnter { .. }) {
                this.submit(cx);
            }
        });
        scan.read(cx).focus_handle(cx).focus(window);
        Self {
            scan,
            actual: true,
            fixture: std::env::var("MES_STATION_MODE").as_deref()==Ok("fixture"),
            busy: false,
            title: "Siap memindai".into(),
            detail: "Daftarkan unit di portal PPIC, lalu pindai barcode.".into(),
            tone: 0x27272a,
            _listener: sub,
        }
    }
    fn submit(&mut self, cx: &mut Context<Self>) {
        let code = self.scan.read(cx).value().trim().to_string();
        if code.is_empty() {
            self.title = "Barcode diperlukan".into();
            self.detail = "Pindai label unit atau ketik barcode dan tekan Enter.".into();
            cx.notify();
            return;
        }
        if self.fixture {
            self.run(vec!["fixture-scan".into(), code], cx);
            return;
        }
        self.run(
            vec![
                "scan".into(),
                code,
                if self.actual { "ON" } else { "OFF" }.into(),
            ],
            cx,
        );
    }
    fn run(&mut self, args: Vec<String>, cx: &mut Context<Self>) {
        if self.busy {
            return;
        }
        self.busy = true;
        self.title = "Memproses permintaan…".into();
        self.detail.clear();
        cx.notify();
        let task = cx.background_executor().spawn(async move { engine(args) });
        cx.spawn(async move|view,cx|{
            let result=task.await;
            let _=view.update(cx,|this,cx|{
                this.busy=false;this.tone=0x27272a;
                match result{
                    Err(msg)=>{this.title="Perlu perhatian".into();this.detail=msg;this.tone=0x8e2943;}
                    Ok(v)=>{
                        let state=v["state"].as_str().unwrap_or("");
                        let id=v["barcode"].as_str().unwrap_or("");
                        let outcome=v["outcome"].as_str().unwrap_or("");
                        match state{
                            "READY"=>{if let Some(url)=v["url"].as_str(){cx.open_url(url)}this.title="Portal lokal siap".into();this.detail="Daftarkan unit di browser, kemudian kembali untuk memindai.".into();}
                            "ACK"=>{this.title=format!("{outcome} · Hasil diterima server");this.detail=format!("{id}   /   STATUS_READY   /   Harapan ON   ·   Aktual {}",v["actual"].as_str().unwrap_or(""));this.tone=if outcome=="PASS"{0x21603e}else{0x8e2943};}
                            "STATION_RESULT"=>{
                                this.title=format!("{outcome} · Hasil fixture WO");
                                this.detail=format!("{id} · {} · {} command · {}",v["wo"].as_str().unwrap_or(""),v["commands"],v["reason"].as_str().unwrap_or(""));
                                this.tone=if outcome=="PASS"{0x21603e}else{0x8e2943};
                            }
                            "REFUSED"=>{this.title="Scan ditolak".into();this.detail=format!("{id} · {}",if v["reason"]=="BARCODE_UNKNOWN"{"Barcode belum terdaftar. Buka portal untuk mendaftarkan unit."}else{"Unit sudah mempunyai run pada simulator."});}
                            "DURABLE"=>{this.tone=0x795100;this.title="Hasil tersimpan lokal".into();this.detail=format!("{id} · Menunggu tanda terima server. Gunakan Sinkronkan hasil.");}
                            "CONFLICT"=>{this.tone=0x795100;this.title="Konflik hasil".into();this.detail="Periksa riwayat sebelum melanjutkan.".into();}
                            "SYNC"=>{let rows=v["results"].as_array().cloned().unwrap_or_default();let ack=rows.iter().filter(|r|r["state"]=="ACK").count();
                                this.title=if rows.is_empty(){"Antrean kosong".into()}else{"Sinkronisasi selesai".into()};
                                this.detail=format!("{ack} hasil diterima dari {} permintaan. Periksa status lain pada trace unit.",rows.len());}
                            _=>{this.title="Status tidak dikenal".into();}
                        }
                    }
                }
                cx.notify();
            });
        }).detach();
    }
}
impl Render for Station {
    fn render(&mut self, _w: &mut Window, cx: &mut Context<Self>) -> impl IntoElement {
        let busy = self.busy;
        div()
            .size_full()
            .flex()
            .flex_col()
            .font_family("Segoe UI")
            .bg(rgb(0xf4f4f2))
            .text_color(rgb(0x18181b))
            .child(
                div()
                    .w_full()
                    .h(px(56.))
                    .px_6()
                    .flex()
                    .items_center()
                    .justify_between()
                    .bg(rgb(0x18181b))
                    .text_color(white())
                    .child("Hexing MES  /  Station")
                    .child("Simulator lokal"),
            )
            .child(
                div()
                    .p_6()
                    .flex()
                    .flex_col()
                    .gap_4()
                    .child(
                        div()
                            .flex()
                            .items_center()
                            .justify_between()
                            .child(div().text_3xl().child("Pengujian fitur"))
                            .child(
                                Button::new("portal")
                                    .label("Buka portal PPIC")
                                    .disabled(busy)
                                    .on_click(cx.listener(|s, _, _, cx| {
                                        s.run(vec!["serve-portal".into()], cx)
                                    })),
                            ),
                    )
                    .child(
                        div()
                            .bg(white())
                            .border_1()
                            .border_color(rgb(0xd4d4d8))
                            .rounded_lg()
                            .p_5()
                            .flex()
                            .flex_col()
                            .gap_3()
                            .child("Barcode unit")
                            .child(Input::new(&self.scan))
                            .child(if self.fixture {
                                div().child("Fixture WO · langkah dari rute unit")
                            } else {
                                div()
                                    .flex()
                                    .gap_2()
                                    .items_center()
                                    .child("Status simulasi")
                                    .child(
                                        Button::new("on")
                                            .label(if self.actual { "● ON" } else { "ON" })
                                            .disabled(busy)
                                            .on_click(cx.listener(|s, _, _, cx| {
                                                s.actual = true;
                                                cx.notify();
                                            })),
                                    )
                                    .child(
                                        Button::new("off")
                                            .label(if self.actual { "OFF" } else { "● OFF" })
                                            .disabled(busy)
                                            .on_click(cx.listener(|s, _, _, cx| {
                                                s.actual = false;
                                                cx.notify();
                                            })),
                                    )
                            })
                            .child(
                                div()
                                    .flex()
                                    .gap_2()
                                    .child(
                                        Button::new("start")
                                            .primary()
                                            .label("Jalankan uji")
                                            .disabled(busy)
                                            .on_click(cx.listener(|s, _, _, cx| s.submit(cx))),
                                    )
                                    .child(
                                        Button::new("sync")
                                            .label("Sinkronkan hasil")
                                            .disabled(busy || self.fixture)
                                            .on_click(cx.listener(|s, _, _, cx| {
                                                s.run(vec!["sync".into()], cx)
                                            })),
                                    ),
                            ),
                    )
                    .child(
                        div()
                            .bg(white())
                            .rounded_lg()
                            .p_5()
                            .flex()
                            .flex_col()
                            .gap_2()
                            .border_1()
                            .border_color(rgb(0xd4d4d8))
                            .child(
                                div()
                                    .text_sm()
                                    .text_color(rgb(0x52525b))
                                    .child("Status station"),
                            )
                            .child(
                                div()
                                    .text_2xl()
                                    .text_color(rgb(self.tone))
                                    .child(self.title.clone()),
                            )
                            .child(self.detail.clone()),
                    ),
            )
    }
}
fn main() {
    Application::new().run(|cx| {
        gpui_component::init(cx);
        Theme::change(ThemeMode::Light, None, cx);
        {
            let theme = Theme::global_mut(cx);
            theme.colors.primary = rgb(0x18181b).into();
            theme.colors.primary_hover = rgb(0x3f3f46).into();
            theme.colors.primary_active = rgb(0x27272a).into();
            theme.colors.primary_foreground = white();
            theme.colors.ring = rgb(0x52525b).into();
            theme.colors.secondary = rgb(0xf4f4f2).into();
        }
        cx.on_window_closed(|cx| {
            if cx.windows().is_empty() {
                cx.quit()
            }
        })
        .detach();
        let bounds = Bounds::centered(None, size(px(920.), px(610.)), cx);
        cx.open_window(
            WindowOptions {
                window_bounds: Some(WindowBounds::Windowed(bounds)),
                window_min_size: Some(size(px(620.), px(500.))),
                titlebar: Some(TitlebarOptions {
                    title: Some("Hexing MES Station".into()),
                    ..Default::default()
                }),
                ..Default::default()
            },
            |w, cx| {
                let view = cx.new(|cx| Station::new(w, cx));
                cx.new(|cx| Root::new(view, w, cx))
            },
        )
        .expect("Gagal membuka MES Station");
        cx.activate(true);
    });
}
