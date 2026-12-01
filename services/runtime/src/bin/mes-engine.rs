#[path = "../engine.rs"]
mod engine;
#[tokio::main(flavor = "current_thread")]
async fn main() {
    match engine::execute(std::env::args().skip(1).collect()).await {
        Ok(reply) => println!("{reply}"),
        Err(e) => {
            println!(
                "{}",
                serde_json::json!({"state":"ERROR","message":e.to_string()})
            );
            std::process::exit(1)
        }
    }
}
