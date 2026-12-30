// Ce qui change d'un pays à l'autre : téléphones, codes postaux, formes de société, mots des pages de contact, messageries.
const list = (s) => s.trim().split(/\s+/);

/** Indicatif, longueurs du numéro sans indicatif ni zéro initial, et préfixe national (« 0 » le plus souvent). */
const DIAL = Object.fromEntries(`
FR 33 9 0|GP 590 9 0|BL 590 9 0|MF 590 9 0|MQ 596 9 0|GF 594 9 0|RE 262 9 0|YT 262 9 0|BE 32 8-9 0|CH 41 9 0|LI 423 7-9 -|LU 352 5-11 -|MC 377 8-9 -|DE 49 6-11 0|AT 43 5-12 0|NL 31 9 0
GB 44 9-10 0|GG 44 10 0|JE 44 10 0|IM 44 10 0|GI 350 8 -|IE 353 7-9 0|ES 34 9 -|AD 376 6-9 -|PT 351 9 -|IT 39 6-11 +|SM 378 6-10 +|VA 39 6-11 +|MT 356 8 -|DK 45 8 -|FO 298 6 -|GL 299 6 -|SE 46 7-9 0|NO 47 8 -|FI 358 5-11 0|AX 358 5-11 0|IS 354 7 -
EE 372 7-8 -|LV 371 8 -|LT 370 8 0|PL 48 9 -|CZ 420 9 -|SK 421 9 0|HU 36 8-9 06|RO 40 9 0|BG 359 7-9 0|SI 386 8 0|HR 385 8-9 0|BA 387 8 0|RS 381 8-9 0|ME 382 8 0|XK 383 8 0|MK 389 8 0|AL 355 8-9 0|GR 30 10 -|CY 357 8 -|MD 373 8 0|UA 380 9 0|BY 375 9 80|TR 90 10 0
CA 1 10 1|US 1 10 1|PR 1 10 1|PM 508 6 0|AU 61 9 0|NZ 64 8-10 0|MA 212 9 0|TN 216 8 -|DZ 213 8-9 0|SN 221 9 -|CI 225 10 +|TH 66 8-9 0|AE 971 8-9 0`.trim().split(/[|\n]/).map((l) => {
  const [land, code, size, trunk] = l.trim().split(' ');
  const [min, max = min] = size.split('-').map(Number);
  return [land, { code, min, max, trunk: { '-': '', '+': 'gardé' }[trunk] ?? trunk }];
}));

const byCode = new Map(Object.values(DIAL).map((d) => [d.code, d]));

/** Numéro national sans son préfixe, ou '' s'il n'a pas une longueur possible. */
function national(s, d) {
  if (d.trunk && d.trunk !== 'gardé' && s.startsWith(d.trunk) && s.length - d.trunk.length >= d.min) s = s.slice(d.trunk.length);
  return s.length >= d.min && s.length <= d.max && !(d.trunk === '0' && s[0] === '0') ? s : '';
}

/** Numéro international (+33299…), ou '' s'il est illisible. « raw » peut être écrit à la façon du pays. */
export function dial(raw, country = '') {
  let s = String(raw ?? '').replace(/\(0\)/g, '').replace(/(?:ext|poste|x)\.?\s*\d+$/i, '').trim();
  const plus = /^\s*\(?\s*(\+|00)/.test(s);
  s = s.replace(/\D/g, '');
  if (/(\d)\1{7}/.test(s)) return '';
  if (!plus) {
    const d = DIAL[country];
    const n = d && national(s, d);
    if (n && d.code === '33' && !/^0[1-9]\d{8}$/.test(s)) return ''; // « 02 99… » : jamais sans son zéro
    return n ? `+${d.code}${n}` : '';
  }
  s = s.replace(/^00/, '');
  for (const size of [3, 2, 1]) {
    const d = byCode.get(s.slice(0, size));
    if (!d) continue;
    const n = national(s.slice(size), d);
    return n ? `+${d.code}${n}` : '';
  }
  return s.length >= 8 && s.length <= 15 ? `+${s}` : '';
}

const CALL = /(?:telefon[a-záéíóúăęőí]*|phone|(?<!\p{L})(?:t[ée]l(?![eé]?(?:fax|faks|kopi))[a-zé]*|tlf|phone|fone|call|fon|ph|mobi?l?[a-z]*|m[óo]vil|cell[a-z]*|gsm|handy|natel|puh|puhelin|sími|telefon[a-záéíóúăęőí]*|numer|tηλ|τηλ[έa-zα-ώ]*|тел[а-я]*|☎|📞|✆))[\s.:°)(–-]{0,6}$/iu;
const NOT_CALL = /^\(?(?:(?:19|20)\d\d\s?[-\/]\s?(?:19|20)\d\d|\d{1,2}[.\/-]\d{1,2}[.\/-](?:19|20)?\d\d)(?![.\/-]?\d)/;

/** Numéros d'un texte : écrits avec leur indicatif, ou annoncés par « Tél. », « Telefon »… Un simple nombre n'en est pas un. */
export function calls(text, country) {
  const out = new Set();
  const own = DIAL[country]?.code;
  for (const m of text.matchAll(/(?<![\d.,/-])\(?(?:\+|00)?\(?\d(?:[\s\u00a0().\/-]{0,3}\d){5,14}(?!\d)/g)) {
    let raw = m[0].trim();
    if (NOT_CALL.test(raw)) continue;
    const after = text.slice(m.index + m[0].length, m.index + m[0].length + 24);
    if (/^\s?:\d/.test(after)) raw = raw.replace(/\s*\d{1,2}$/, '');
    const first = raw.split(/\s{2,}/)[0];
    if (dial(first, country) && !dial(raw, country)) raw = first;
    const tail = /^\s+\p{L}{3}/u.test(after) && raw.match(/^(.*\d)\s(\d{4,5})$/);
    if (tail && POST[country] && new RegExp(`^(?:${POST[country]})$`).test(tail[2]) && tail[1].replace(/\D/g, '').length >= 9 && dial(tail[1], country) && !/^\+436[4-9]\d{0,7}$/.test(dial(tail[1], country))) raw = tail[1];
    const plus = /^\(?(\+|00)/.test(raw);
    if (!plus && !CALL.test(text.slice(Math.max(0, m.index - 24), m.index))) continue;
    const n = dial(raw, country);
    if (n && (!plus || !own || n.startsWith(`+${own}`))) out.add(n);
    if (out.size >= 5) break;
  }
  return [...out];
}

/** Le numéro connu (« +41… ») figure-t-il dans ce texte, quelle que soit sa ponctuation ? */
export function called(text, number) {
  const digits = number.replace(/\D/g, '');
  const d = [3, 2, 1].map((n) => byCode.get(digits.slice(0, n))).find(Boolean);
  if (!d) return false;
  const rest = digits.slice(d.code.length);
  if (rest.length < 6) return false;
  const gap = '[\\s\\u00a0().\\/-]{0,3}';
  const trunk = d.trunk === 'gardé' || !d.trunk ? '' : `(?:\\(?${d.trunk}\\)?${gap})?`;
  // Court et sans indicatif, ce pourrait être un autre nombre : il faut alors l'indicatif.
  const head = `(?:(?:\\+|00)${gap}${[...d.code].join(gap)}${gap}${trunk}${rest.length < 8 ? ')' : `|${d.trunk && d.trunk !== 'gardé' ? `\\(?${d.trunk}\\)?${gap}` : ''}${d.trunk === '1' ? '|' : ''})`}`;
  return new RegExp(`(?<![\\d+])\\(?${head}${[...rest].join(gap)}(?!\\d)`).test(text);
}

/** Numéros gratuits, à coût partagé ou de service : un standard, pas un commerce. */
export const SHARED_PHONE = /^\+(338|49(?:800|180|700|900|137)|41(?:800|84\d|90\d)|43(?:800|8[12]0|9\d\d)|44(?:80[08]|84\d|87\d|3\d\d|9\d\d)|32(?:800|70|78|90\d)|31(?:800|900|88)|39(?:80\d|84\d|199|89\d)|34(?:80\d|90\d)|351(?:80\d|70[78])|353(?:1800|818|1890)|1(?:800|833|844|855|866|877|888|900)|47(?:80\d|81\d)|45(?:80|90)|46(?:20|77|900)|358(?:800|600|700)|48(?:80\d|70\d))\d+$/;

/** Codes postaux : un modèle par pays, sur un texte sans ponctuation ni majuscules. */
const FIVE = '\\d{5}';
const FOUR = '\\d{4}';
const POST = {
  GB: '[a-z]{1,2}\\d[a-z\\d]? ?\\d[a-z]{2}', IE: '[a-z]\\d[\\dw] ?[a-z\\d]{4}', CA: '[a-z]\\d[a-z] ?\\d[a-z]\\d', NL: `${FOUR} ?[a-z]{2}`, PT: `${FOUR} \\d{3}`, PL: '\\d{2} \\d{3}', CZ: '\\d{3} ?\\d{2}', SK: '\\d{3} ?\\d{2}', SE: '\\d{3} ?\\d{2}', GR: '\\d{3} ?\\d{2}',
  RO: '\\d{6}', IS: '\\d{3}', MT: '[a-z]{3} ?\\d{4}', US: `${FIVE}(?: \\d{4})?`, LT: FIVE, LV: FOUR,
};
for (const c of list('CH LI BE LU AT DK NO HU BG SI CY MK MD AL AU NZ GL')) POST[c] = FOUR;
for (const c of list('FR GP MQ GF RE YT BL MF PM MC DE IT SM VA ES AD HR RS BA ME EE FI AX UA TR XK')) POST[c] ??= FIVE;
for (const c of list('GG JE IM GI')) POST[c] = POST.GB;
export const postal = (country) => POST[country] ?? '';

/** Formes de société : sans elles, le nom reste entier. Celles qui sont aussi des mots (« Spa », « Zoo », « As ») n'y sont pas. */
export const SHAPES = list('gmbh ohg gesmbh ltd llc bvba vof cvba srls lda ltda unipessoal oy oyj uab spol nyrt zrt jdoo asbl vzw sagl sarl sprl ltee aktiebolag osauhing');
/** Aussi des initiales ou de vrais noms (« KG Coiffure », « CIC ») : formes seulement en fin de nom. */
export const TAILS = new Set(list('limited limitee ag kg ug mbh gbr plc llp cic inc bv nv srl slu sll aps ehf sro kft doo ood eood'));
/** Formes de deux ou trois lettres, ailleurs de simples initiales (« Carrosserie MB ») : seulement dans leur pays. */
export const LOCAL = { SE: 'ab hb kb', FI: 'ab kb', AX: 'ab kb', NO: 'as asa', DK: 'as', EE: 'ou as', LV: 'sia as', LT: 'mb', HU: 'bt', CZ: 'as', SK: 'as' };
const POINTS = { ES: 'sl sc', AD: 'sl', PL: 'sc', BE: 'bv nv sc', NL: 'bv nv', HR: 'dd', SI: 'dd', BA: 'dd' }; // celles-ci, seulement avec des points
/** Les mêmes, écrites avec des points : « s.r.o. », « Sp. z o.o. », « A/S ». Les secondes, en tête du nom, seraient des initiales. */
const dotted = (l) => list(l).map((x) => [...x].join('\\. ?')).join('|');
const points = new Map();
export const dots = (country = '') => points.get(country) ?? points.set(country, new RegExp(`(?<![\\p{L}\\p{N}./])(?:${dotted('sarl sasu sas eurl snc sci scp sa')}|(?<!^\\s*)(?:sp\\.? ?z ?o\\. ?o|spol\\. ?s ?r\\. ?o|sp\\. ?k|[ai]/s|${dotted(`jdoo srl sro doo spa slu ${LOCAL[country] ?? ''} ${POINTS[country] ?? ''}`)}))\\.?(?!\\.?[\\p{L}\\p{N}]|/)`, 'giu')).get(country);

/** Mots courants qu'un commerce de ces pays ajoute à son nom : ils ne le distinguent pas de ses confrères. */
export const COMMONPLACE = list(`restaurant ristorante restaurante restaurang ravintola restauracja restaurace restauracia etterem trattoria osteria pizzeria pizza gasthaus gasthof gaststatte wirtshaus kneipe taverna taverne bistro brasserie grill imbiss kebab sushi burger tapas cafe caffe cafeteria kaffee koffie coffee kavarna kawiarnia kahvila kohvik bar pub inn tavern lounge
hotel hotels albergo pension pensione hostal hostel guesthouse apartment apartments apartamentos appartement ferienwohnung casa haus house home residence camping bed breakfast
friseur coiffeur frisor frisør frisorsalong kapper kapsalon parrucchiere peluqueria cabeleireiro fryzjer kadernictvi hair hairdresser haircut barber barbers barbershop salon studio beauty kosmetik kosmetikstudio schoonheidssalon estetica nails nagelstudio spa wellness massage tattoo
backerei baeckerei backer konditorei bakkerij bakker panetteria panificio pasticceria panaderia pasteleria padaria bakery bageri piekarnia cukiernia pekarna metzgerei fleischerei slagerij macelleria carniceria butcher butchers slakteri
apotheke apotheek farmacia pharmacy chemist apotek apteekki apteka aptieka apteek vaistine lekarna optik optiek ottica optica opticians optician optiker
zahnarzt zahnarztpraxis praxis arzt arztpraxis hausarzt tandarts tandartspraktijk huisarts dentista dentist dental dentale studio medico clinica clinic klinik kliniek physio physiotherapie fysiotherapie fisioterapia physiotherapy praktijk doctor doctors surgery medical centre center zentrum centrum centro centrale tierarzt dierenarts veterinario vet vets
rechtsanwalt rechtsanwalte anwalt anwaltskanzlei kanzlei advocaat advocaten avvocato studio legale abogado abogados advogado advokat solicitor solicitors lawyer lawyers law legal notar notaris notaio notaria steuerberater steuerberatung treuhand accountant accountants accounting boekhouder commercialista asesoria gestoria
immobilien makelaar makelaardij immobiliare inmobiliaria imobiliaria estate agents agency agentur agenzia agencia agentschap real architekt architekten architekturburo architetto arquitecto architects architect
autohaus autowerkstatt werkstatt kfz garage officina taller oficina autobedrijf motors cars auto automobile autos bilverkstad tyres reifen banden
elektro elektriker electric electrical idraulico fontanero plumbing plumber sanitar heizung installateur schreinerei tischlerei falegnameria carpinteria joinery maler schilder bau bouw construction construcciones costruzioni builders building dachdecker roofing
blumen bloemen bloemist fiori fioraio floristeria florist flowers flower boekhandel buchhandlung libreria livraria bookshop books schuhe schoenen calzature zapateria shoes juwelier gioielleria joyeria jewellers jewelry mode moda fashion boutique shop store geschaft laden winkel negozio tienda loja butikk butik sklep obchod market markt mercato mercado supermarkt supermarket kiosk
schule school scuola escuela escola academy akademie kindergarten creche nursery verein club association stiftung foundation church kirche gemeinde
service services group gruppe groep gruppo grupo international solutions consulting beratung online web shop official offiziell the der die das den dem und and van het een il lo gli una uno e di della delle del dei la los las el un una y en os as do dos da das i og och ja`);

const MAILBOX = list(`gmail googlemail orange wanadoo free sfr laposte hotmail outlook live msn yahoo ymail icloud me mac bbox neuf numericable aol gmx protonmail proton pm zoho mail
bluewin sunrise hispeed bluemail ticino hin svmed-hin gmx skynet telenet scarlet proximus belgacom voo pandora tvcablenet pt internet vo web t-online freenet arcor online vodafone vodafonemail kabelmail unitymedia netcologne ewetel osnanet versanet aon chello a1 inode utanet
ziggo kpnmail kpnplanet xs4all hetnet planet home casema upcmail quicknet zonnet solcon caiway btinternet btconnect btopenworld sky talktalk virginmedia ntlworld blueyonder tiscali plusnet eircom iol libero virgilio alice tin inwind iol fastwebnet tim telefonica terra ono sapo netcabo clix
seznam centrum email volny atlas azet zoznam post wp o2 onet interia op poczta gazeta vp freemail citromail t-email abv dir otenet hol forthnet siol net inet kolumbus elisa welho telia bredband comhem spray online broadpark frisurf tdcadsl inbox apollo one takas mail hot
videotron bell sympatico rogers shaw telus cogeco eastlink sasktel mts ns nbnet nb nl cgocable globetrotter`);
// « net », « email », « web » ou « online » sont aussi des noms de sociétés : seulement avec la fin connue.
const NARROW = { web: 'de', online: '(?:de|no)', net: 'hr', email: 'cz', post: 'sk', mail: '(?:com|ee|bg|de)', home: 'nl', planet: 'nl', op: 'pl', wp: 'pl', vp: 'pl', o2: '(?:pl|co\\.uk)', me: 'com', mac: 'com', pt: 'lu', internet: 'lu', vo: 'lu', a1: 'net', tim: 'it', alice: 'it', tin: 'it', iol: '(?:it|ie)', sky: 'com', hot: 'ee', dir: 'bg', one: 'lt', takas: 'lt', atlas: 'cz', terra: 'es', ono: 'com', hol: 'gr', bell: 'net', ns: 'sympatico\\.ca', nb: 'sympatico\\.ca', nl: 'rogers\\.com', mts: 'net', free: 'fr', orange: '(?:fr|be|es|pl)', live: '[a-z.]+', pm: 'me', centrum: '(?:cz|sk)', gazeta: 'pl', apollo: 'lv', spray: 'se', elisa: '(?:fi|com)', shaw: 'ca', telus: 'net', bluemail: 'ch', ticino: 'com', hin: 'ch', 'svmed-hin': 'ch', pandora: 'be', scarlet: 'be', voo: 'be', arcor: 'de', vodafone: '[a-z]{2}' };
export const FREE = new RegExp(`@(?:${[...new Set(MAILBOX)].map((m) => (NARROW[m] ? `${m}\\.${NARROW[m]}$` : `${m}\\.[a-z.]{2,6}$`)).join('|')})`);

/** Liens des pages utiles, dans les langues d'Europe et du Canada. */
export const CONTACT = /contact|kontakt|contatt|contatos?\b|contacto|kapcsolat|yhteys|epikoin|επικοιν|контакт|hafa.?samband|hafdu|kontaktai|saziņa|susisiek|get.?in.?touch|nous[- ]?(joindre|ecrire|écrire)|(find|reach|call).?us\b/i;
export const LEGAL = /mentions?[-_ ]?l[eé]gales|legal|imprint|impressum|impresszum|colofon|note[-_ ]legali|aviso[-_ ]legal|offenlegung/i;
export const ABOUT = /datenschutz|privac|integritet|personvern|privatliv|tietosuoja|ochrana|soukrom|zasady|adatv[eé]del|gizlilik|\bagb\b|terms|voorwaarden|condizioni|condiciones|condi[cç][oõ]es|[uü]ber[-_ ]?uns|over[-_ ]?ons|chi[-_ ]siamo|qui[eé]nes[-_ ]somos|sobre[-_ ]n[oó]s|om[-_ ]?oss|om[-_ ]?os\b|meist[aä]|o[-_ ]n[aá]s\b|rolunk|about|anfahrt|standort|filiale|route\b|dove[-_ ]siamo|d[oó]nde[-_ ]estamos|onde[-_ ]estamos|locations?\b|directions|find[-_ ]us|visit[-_ ]us|opening[-_ ]?(?:times|hours)|öffnungszeiten|openingsuren|orari|horarios?|team\b/i;
/** Chemins habituels, essayés quand aucun lien n'y mène. */
const DE = ['/kontakt', '/impressum', '/datenschutz'];
const PATHS = {
  FR: [], DE, AT: DE, LI: DE, NL: ['/contact', '/privacy', '/over-ons'], IT: ['/contatti', '/privacy-policy', '/chi-siamo'], SM: ['/contatti'], ES: ['/contacto', '/aviso-legal', '/politica-de-privacidad'], AD: ['/contacte', '/contacto', '/avis-legal'],
  PT: ['/contactos', '/contacto', '/politica-de-privacidade'], GB: ['/contact-us', '/contact', '/privacy-policy', '/about-us'], DK: ['/kontakt', '/om-os'], NO: ['/kontakt', '/kontakt-oss', '/personvern'], SE: ['/kontakt', '/kontakta-oss', '/om-oss'], FI: ['/yhteystiedot', '/ota-yhteytta', '/tietosuojaseloste'], IS: ['/hafa-samband', '/um-okkur'],
  PL: ['/kontakt', '/polityka-prywatnosci'], CZ: ['/kontakt', '/kontakty'], SK: ['/kontakt', '/kontakty'], HU: ['/kapcsolat', '/impresszum', '/adatvedelem'], RO: ['/contact', '/despre-noi'], SI: ['/kontakt', '/o-nas'], HR: ['/kontakt', '/o-nama'], EE: ['/kontakt', '/meist'], LV: ['/kontakti', '/par-mums'], LT: ['/kontaktai', '/apie-mus'],
  BG: ['/contacts', '/kontakti'], GR: ['/epikoinonia', '/contact'], CH: ['/kontakt', '/contact', '/impressum', '/contatti', '/datenschutz'], BE: ['/contact', '/mentions-legales', '/privacy', '/over-ons'], LU: ['/contact', '/kontakt', '/mentions-legales', '/impressum'], CA: ['/contact', '/contact-us', '/nous-joindre', '/privacy-policy'],
};
export const paths = (country) => PATHS[country] ?? (country ? ['/contact', '/kontakt', '/contact-us', '/privacy-policy'] : []);

/** Rues : écritures courtes et longues, par langue. Les deux côtés d'une comparaison passent par ici. */
const WAY = { DE: 'de', AT: 'de', LI: 'de', CH: 'de fr it', LU: 'de fr', NL: 'nl', BE: 'nl fr', MC: 'fr', GB: 'en', IE: 'en', CA: 'en fr', US: 'en', AU: 'en', NZ: 'en', MT: 'en', IT: 'it', SM: 'it', ES: 'es', AD: 'es', PT: 'pt', DK: 'nord', NO: 'nord', SE: 'nord', PL: 'pl', CZ: 'pl', SK: 'pl' };
const SHORTS = {
  de: [[/([a-z]{3,})str\b/g, '$1strasse'], [/\bstr\b/g, 'strasse'], [/([a-z]{3,})pl\b/g, '$1platz']], nl: [[/([a-z]{3,})str\b/g, '$1straat'], [/([a-z]{3,})ln\b/g, '$1laan']],
  fr: [[/\bav\b/g, 'avenue'], [/\b(bd|blvd|boul)\b/g, 'boulevard'], [/\bpl\b/g, 'place'], [/\brte\b/g, 'route'], [/\bch\b/g, 'chemin'], [/\br\b/g, 'rue']],
  en: [[/\brd\b/g, 'road'], [/\bst\b/g, 'street'], [/\b(ave|av)\b/g, 'avenue'], [/\bln\b/g, 'lane'], [/\bsq\b/g, 'square'], [/\bdr\b/g, 'drive'], [/\bblvd\b/g, 'boulevard'], [/\bpl\b/g, 'place']],
  it: [[/\bv le\b/g, 'viale'], [/\bp (za|zza)\b/g, 'piazza'], [/\bpza\b/g, 'piazza'], [/\bc so\b/g, 'corso'], [/\bv\b/g, 'via']],
  es: [[/\bc\b/g, 'calle'], [/\b(avda|avd|av)\b/g, 'avenida'], [/\b(pl|pza|plza)\b/g, 'plaza'], [/\bp (de|del)\b/g, 'paseo $1']], pt: [[/\br\b/g, 'rua'], [/\bav\b/g, 'avenida'], [/\b(pc|pca)\b/g, 'praca']],
  nord: [[/([a-z]{3,})(gt|g)\b/g, '$1gate'], [/([a-z]{3,})(vn|v)\b/g, '$1vej']], pl: [[/\b(ul|ulica|al|nam|c p)\b/g, ' ']],
};
export const street = (text, country) => (WAY[country] ?? '').split(' ').flatMap((l) => SHORTS[l] ?? []).reduce((t, [re, long]) => t.replace(re, long), text).replace(/ +/g, ' ');

/** Pays où les offices de tourisme et les mairies sont lus aussi. */
export const NEARBY = new Set(list('FR GP MQ GF RE YT BL MF PM BE CH LI LU MC DE AT NL GB GG JE IM GI IE ES AD PT IT SM VA MT DK FO SE NO FI AX IS EE LV LT PL CZ SK HU RO BG SI HR BA RS ME XK MK AL GR CY CA'));
