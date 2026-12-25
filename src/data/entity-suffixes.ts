/**
 * Public suffixes used to expand entities (`example.*`) in network filters.
 *
 * declarativeNetRequest can only match concrete domains. These are the
 * suffixes that sites with a presence in many countries, and sites that hop
 * between domains, actually use; the full Public Suffix List would turn every
 * entity into ten thousand domains.
 */
const GENERIC =
  'com net org info biz io co me tv cc to app dev xyz online site live club pro top fun link click one world life ' +
  'media news video blog space store shop website stream host icu vip bid win lol wtf pw ws sx is nu la ag li gg im ' +
  'st sh si so fm am ac gs ms vc bz buzz cam cfd sbs cyou guru run rocks zone today plus asia mobi name art moe ink ' +
  'monster rest skin quest bond boats lat red';
const COUNTRY =
  'de fr it es nl be ch at pl cz sk hu ro bg gr pt se no dk fi ie ru su ua by kz lt lv ee rs hr ba mk al tr il in ' +
  'pk ir ae sa eg ma tn dz ng ke gh za jp kr cn tw hk sg my id th vn ph au nz ca us mx br ar cl pe uy ec ve eu uk ' +
  'co.uk co.il co.jp co.kr co.in co.id co.nz co.za co.th com.au com.br com.mx com.ar com.co com.pe com.tr com.ua ' +
  'com.hk com.tw com.sg com.my com.ph com.vn com.pk com.sa com.eg com.ng com.gr com.pl com.es';

export const ENTITY_SUFFIXES: readonly string[] = `${GENERIC} ${COUNTRY}`.split(' ');
