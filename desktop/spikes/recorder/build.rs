// The screencapturekit crate's build script adds the Swift runtime rpath to
// its own targets only. A binary that links it needs the same line, or dyld
// stops at launch with "Library not loaded: @rpath/libswift_Concurrency.dylib".
fn main() {
    println!("cargo:rustc-link-arg=-Wl,-rpath,/usr/lib/swift");
}
