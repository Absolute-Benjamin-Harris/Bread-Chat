// Host tool that generates the Swift/Kotlin foreign-language bindings from the
// compiled library's embedded UniFFI metadata. Invoked by build-apple.sh.
fn main() {
    uniffi::uniffi_bindgen_main()
}
