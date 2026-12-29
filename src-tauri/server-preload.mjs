// Preloaded into the bundled server (node --import). The app keeps this process's stdin open for as
// long as it runs, so stdin closing means the app is gone, however it went: quit, crash or kill.
// Without this the server would outlive the app and keep the port for the next launch.
process.stdin.on("end", () => process.exit(0));
process.stdin.on("error", () => process.exit(0));
process.stdin.resume();
