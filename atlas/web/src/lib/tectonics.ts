// Short tectonic settings for the story intros. Plate-motion numbers are not typed here:
// they come from the GPS rigid-plate model evaluated at each epicentre (sequences/index.json).
import type { Lang } from "./i18n";

export type MotionKey = "AT" | "AR" | "AT_rel_AR";
export interface Setting { boundary: Record<Lang, string>; text: Record<Lang, string>; motion: MotionKey; motionLabel: Record<Lang, string>; caveat?: Record<Lang, string>;
  /** PB2002 plate pair whose boundary is highlighted near the epicentre (null: no single boundary) */
  pair: [string, string] | null }

const NAF: Omit<Setting, "text"> = {
  boundary: { tr: "Kuzey Anadolu Fayı · Anadolu–Avrasya sınırı", en: "North Anatolian Fault · Anatolia–Eurasia boundary" },
  motion: "AT", motionLabel: { tr: "Anadolu, Avrasya'ya göre", en: "Anatolia relative to Eurasia" },
  pair: ["AT", "EU"],
};
const EAF: Omit<Setting, "text"> = {
  boundary: { tr: "Doğu Anadolu Fayı · Anadolu–Arap sınırı", en: "East Anatolian Fault · Anatolia–Arabia boundary" },
  motion: "AT_rel_AR", motionLabel: { tr: "Anadolu, Arap levhasına göre", en: "Anatolia relative to Arabia" },
  pair: ["AT", "AR"],
};
const WEST: Omit<Setting, "text"> = {
  boundary: { tr: "Batı Anadolu–Ege genişleme bölgesi", en: "Western Anatolia–Aegean extensional province" },
  motion: "AT", motionLabel: { tr: "Rijit Anadolu modeli, Avrasya'ya göre", en: "Rigid Anatolia model, relative to Eurasia" },
  caveat: { tr: "Bu bölge kendi içinde K–G yönünde gerilerek açılıyor; rijit levha hızı yalnızca genel yönü gösterir.",
    en: "This region stretches internally N–S; the rigid-plate velocity only shows the overall direction." },
  pair: null,
};

export const SETTINGS: Record<string, Setting> = {
  "izmit-1999": { ...NAF, text: {
    tr: "Anadolu levhası, doğuda Arap levhasının itmesi ve batıda Ege'nin çekmesiyle batıya kaçıyor. Kuzey Anadolu Fayı bu hareketi taşıyan sağ yanal bir fay. 17 Ağustos 1999'da Gölcük–İzmit kesimi kırıldı.",
    en: "The Anatolian plate escapes west, pushed by Arabia in the east and pulled by the Aegean in the west. The North Anatolian Fault is the right-lateral fault that carries this motion. On 17 August 1999 the Gölcük–İzmit section ruptured." } },
  "duzce-1999": { ...NAF, text: {
    tr: "İzmit depreminden üç ay sonra Kuzey Anadolu Fayı'nın hemen doğudaki Düzce kesimi kırıldı. Hikâyenin 'önce' kısmında İzmit artçılarını da göreceksin.",
    en: "Three months after İzmit, the Düzce section just east of it on the North Anatolian Fault ruptured. The 'before' part of this story includes İzmit aftershocks." } },
  "silivri-2025": { ...NAF, text: {
    tr: "Marmara Denizi altında Kuzey Anadolu Fayı'nın kuzey kolu uzanır. 23 Nisan 2025'te Silivri açıklarında bu sistem üzerinde M6'nın üzerinde bir deprem oldu.",
    en: "The northern branch of the North Anatolian Fault runs beneath the Sea of Marmara. On 23 April 2025 an earthquake above M6 struck this system off Silivri." } },
  "elazig-2020": { ...EAF, text: {
    tr: "Arap levhası kuzeye ilerlerken Anadolu batıya kayar. Aradaki sınır sol yanal Doğu Anadolu Fayı'dır. 24 Ocak 2020'de Sivrice–Pütürge kesimi kırıldı.",
    en: "As Arabia moves north, Anatolia slides west. The boundary between them is the left-lateral East Anatolian Fault. On 24 January 2020 its Sivrice–Pütürge section ruptured." } },
  "kahramanmaras-2023": { ...EAF, text: {
    tr: "6 Şubat 2023'te Doğu Anadolu Fayı'nın güney kesimleri yüzlerce kilometre boyunca kırıldı. Dokuz saat sonra kuzeydeki Çardak–Sürgü fayında ikinci büyük deprem oldu.",
    en: "On 6 February 2023 the southern East Anatolian Fault ruptured over hundreds of kilometres. Nine hours later a second large earthquake struck the Çardak–Sürgü fault to the north." } },
  "van-2011": {
    boundary: { tr: "Arap–Avrasya çarpışma bölgesi", en: "Arabia–Eurasia collision zone" },
    motion: "AR", motionLabel: { tr: "Arap levhası, Avrasya'ya göre", en: "Arabia relative to Eurasia" },
    text: { tr: "Doğu Anadolu, kuzeye ilerleyen Arap levhası ile Avrasya arasında sıkışıyor. 23 Ekim 2011 Van depremi bu sıkışmanın yarattığı ters (bindirme) faylanmayla oldu.",
      en: "Eastern Anatolia is squeezed between northward-moving Arabia and Eurasia. The 23 October 2011 Van earthquake was reverse (thrust) faulting caused by this shortening." },
    pair: ["AR", "EU"],
  },
  "izmir-2020": { ...WEST, text: {
    tr: "Ege ve Batı Anadolu'da kabuk kuzey–güney yönünde gerilerek incelir ve normal faylar oluşur. 30 Ekim 2020'de Sisam adasının kuzeyindeki normal fay kırıldı.",
    en: "In the Aegean and western Anatolia the crust is stretched north–south and thinned, forming normal faults. On 30 October 2020 the normal fault north of Samos ruptured." } },
  "sindirgi-2025": { ...WEST, text: {
    tr: "Sındırgı, Batı Anadolu'nun gerilen kabuğunda yer alıyor. 10 Ağustos 2025'teki M6 depreminden sonra bölgede aylarca süren yoğun bir deprem etkinliği oldu.",
    en: "Sındırgı sits in the stretching crust of western Anatolia. The M6 earthquake of 10 August 2025 was followed by months of intense activity." } },
};

export function azimuthWord(az: number, lang: Lang) {
  const tr = ["kuzey", "kuzeydoğu", "doğu", "güneydoğu", "güney", "güneybatı", "batı", "kuzeybatı"];
  const en = ["north", "north-east", "east", "south-east", "south", "south-west", "west", "north-west"];
  const i = Math.round(((az % 360) + 360) % 360 / 45) % 8;
  return (lang === "tr" ? tr : en)[i];
}
