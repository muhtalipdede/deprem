import type { CapacitorConfig } from "@capacitor/cli";

// The app ships the static export of atlas/web (catalogue, faults, sequences,
// forecast — all under out/data), so it works fully offline.
const config: CapacitorConfig = {
  appId: "com.muhtalipdede.depremanalizi",
  appName: "Deprem Analizi",
  webDir: "../web/out",
  backgroundColor: "#05080f",
  android: {
    // WebGL-heavy page: keep the WebView on the GPU and let it fill the screen.
    allowMixedContent: false,
  },
  ios: {
    // keep content clear of the notch / home indicator without touching the web code
    contentInset: "always",
    backgroundColor: "#05080f",
  },
  plugins: {
    SplashScreen: { launchShowDuration: 800, backgroundColor: "#05080f", showSpinner: false },
    StatusBar: { style: "DARK", backgroundColor: "#05080f", overlaysWebView: false },
  },
};

export default config;
