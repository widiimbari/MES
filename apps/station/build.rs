fn main() {
    println!("cargo:rerun-if-env-changed=MES_NATIVE_IMPORTS");
    if let Some(path) = std::env::var_os("MES_NATIVE_IMPORTS") {
        println!(
            "cargo:rustc-link-search=native={}",
            std::path::PathBuf::from(path).display()
        );
    }
}
