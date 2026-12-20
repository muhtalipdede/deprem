# Deprem Analizi — mobil uygulama (Android / iOS)

`atlas/web` sitesinin statik dışa aktarımını [Capacitor](https://capacitorjs.com) ile yerel bir
uygulamaya saran ince bir kabuk. Web koduna dokunmaz: uygulama `../web/out` klasörünü paketler.
Katalog, faylar, hikâyeler ve 2027 olasılık verisi `out/data` içinde olduğu için uygulama
**çevrimdışı** çalışır (paket ≈ 40 MB).

## Gereksinimler

- Node ≥ 24 (Capacitor 9 CLI bunu istiyor; Homebrew `node` yeterli)
- Android: Android Studio (SDK 37) + JDK 21
- iOS: Xcode 26+ (Swift Package Manager kullanılıyor, CocoaPods gerekmez)

## Kurulum ve derleme

```bash
cd atlas/web && npm ci            # web bağımlılıkları (bir kez)
cd ../mobile && npm ci            # Capacitor bağımlılıkları (bir kez)
npm run build                     # web'i statik derler + android/ios'a kopyalar (cap sync)
npm run android                   # Android Studio'da açar → ▶ Run
npm run ios                       # Xcode'da açar → takımını seç → ▶ Run
npm run apk                       # komut satırından debug APK:
                                  #   android/app/build/outputs/apk/debug/app-debug.apk
```

Web tarafında her değişiklikten sonra `npm run build` yeterli; yerel projeler yeniden üretilmez.

## Notlar

- Uygulama kimliği: `com.muhtalipdede.depremanalizi`, adı: **Deprem Analizi** (`capacitor.config.ts`).
- İkon ve açılış ekranı `assets/` içindeki PNG'lerden üretilir (`web/app/icon.svg` ile aynı çizim).
  Değiştirince `npm run assets` çalıştır.
- `android/app/src/main/assets/public` ve `ios/App/App/public` git'e girmez; `cap sync` her seferinde
  yeniden kopyalar.
- Mağazaya yüklemek için imzalı sürüm: Android Studio → *Build › Generate Signed App Bundle*,
  Xcode → *Product › Archive*.
