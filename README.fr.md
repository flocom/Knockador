# Knockador

[English](README.md) · Français

![Écran de Knockador : carte et liste d'entreprises autour de Montréal (données inventées)](docs/screenshot.jpg)

Knockador liste les entreprises autour d'un lieu, dans le rayon de votre choix (de 100 m à 50 km), et cherche comment
les contacter : téléphone, e-mail, site, réseaux sociaux, page de contact. Les résultats s'affichent sur une carte et dans
une liste à filtrer, puis s'exportent en CSV pour Excel.

- **Avec ou sans site web.** Un filtre montre les entreprises sans site, y compris celles dont le site a disparu.
- **En France** : toutes les entreprises ouvertes du registre officiel, avec activité, adresse, SIRET et effectif.
- **Partout dans le monde** : les lieux connus d'Overture Maps et d'OpenStreetMap.

Aucune clé d'API et aucun fichier `.env` ne sont nécessaires. L'écran est en français ou en anglais, selon la langue du
navigateur ; un menu permet d'en changer.

## Importer des contacts

Le bouton **Importer** complète une recherche avec un fichier CSV ou JSON : fournisseur de données, autre outil ou vos propres
clients. Les lignes sont rapprochées par SIRET, page sociale, téléphone, nom et lieu. Les entreprises manquantes de la zone
sont ajoutées, et leur site est lu pour y chercher un e-mail. À vous de vérifier que vous avez le droit d'utiliser ces données.

## Obtenir un nombre d'e-mails

Indiquez combien d'entreprises avec e-mail vous voulez : Knockador élargit seul le rayon, jusqu'à 20 km, pour les trouver. Le
bouton **Ne plus élargir** l'arrête. Il s'arrête aussi quand la zone devient trop dense ou qu'une base ne répond pas.

Une adresse est retirée quand son domaine n'existe plus ou refuse tout courrier. Seul le DNS est interrogé : aucun serveur mail
n'est contacté, et aucune adresse n'est devinée. Ce que vous ajoutez ou importez vous-même n'est jamais retiré.

## Chercher l'e-mail d'une seule entreprise

Chaque fiche a un bouton **Chercher l'e-mail**. Knockador relit aussitôt son site, ou le cherche, puis les archives du web, et
affiche ce qu'il trouve. Il ne lit pas Facebook, qui l'interdit : ouvrez la page vous-même, copiez son texte et collez-le dans la
fiche. Knockador en sort l'e-mail, le téléphone et le site, et vous choisissez ce que vous ajoutez. Le texte collé n'est pas
gardé. Vos ajouts restent après une actualisation et peuvent se retirer.

Quand l'adresse n'est ni sur son site ni sur sa page Facebook, un annuaire, la mairie ou une association de commerçants la
publie parfois. La fiche propose des recherches Google toutes prêtes : par son nom, par son téléphone, ou pour trouver sa page
Facebook. Elles s'ouvrent dans votre navigateur. Copiez toute la page de résultats et collez-la : l'adresse au nom du commerce
passe en tête et se coche, les autres sont marquées « À vérifier ».

Les filtres **Sans e-mail**, **Sans e-mail, avec formulaire de contact** et **Sans e-mail, avec page Facebook** montrent les fiches à compléter, et le bouton **Suivante sans
e-mail** les enchaîne.

## Réglages

Le lien **Réglages**, en haut à gauche, permet de choisir les bases consultées, la lecture des sites et le rayon proposé, de faire
relire les sites et de changer le mot de passe. Tout est activé au départ : il n'y a rien à régler pour commencer.

## D'où viennent les contacts

1. Overture Maps et OpenStreetMap, dans le monde entier.
2. En France, les annuaires officiels : artisans RGE (ADEME), professionnels bio (Agence Bio), professionnels de santé,
   diagnostiqueurs immobiliers, écoles et services publics. Ils donnent des e-mails même sans site. Les plus gros se
   téléchargent une fois par mois, avec la liste des noms de domaine en .fr (environ 330 Mo, dont 30 Mo sont gardés).
3. Les sites des entreprises : Knockador lit l'accueil, la page de contact, les mentions légales, puis d'autres pages
   probables quand il manque un téléphone ou un e-mail. Il comprend WordPress, Shopify, PrestaShop, Wix, Joomla, TYPO3, les
   sites en JavaScript et les façons courantes d'écrire une adresse dans le code. Si aucun site n'est connu, il en cherche un
   et ne le garde que si le téléphone, le SIREN ou l'adresse correspond. Il essaie aussi ses autres noms, comme celui du
   lien de sa page Facebook. Si le site connu ne montre aucun e-mail, il regarde ceux qu'il cite et en cherche un meilleur. La liste est utilisable pendant ce temps.
   Si une base ne répond pas, la recherche repart toute seule un peu plus tard.
4. En France, les sites des mairies et des offices de tourisme voisins, qui ont souvent une page par commerce ou un
   annuaire des commerçants et des associations, et les données
   touristiques publiées par les Pays de la Loire, le Pas-de-Calais, l'Île-de-France, le Centre-Val de Loire et Issy-les-Moulineaux.
   La Base nationale des commerces ouverte, interrogée par SIREN et par téléphone, complète aussi les sites et les e-mails,
   dans la même ville seulement.
5. Foursquare (données ouvertes) complète les commerces déjà trouvés : sites et e-mails, dans le monde entier.
6. Les archives publiques du web (Common Crawl) : beaucoup de sites ont remplacé leur adresse par un formulaire, ou ne répondent
   plus. Knockador retrouve celle qu'ils montraient et ne la garde que si son domaine reçoit encore du courrier. Il ne prend
   que l'adresse d'un service (contact@…) ou faite du nom du commerce, et ne consulte jamais les archives d'un site qui refuse les robots.
7. Les voisines : deux boutiques du même commerçant ou les avocats d'un même cabinet répondent souvent au même téléphone. Si une
   seule a un e-mail, l'autre le reçoit aussi, avec la mention « E-mail partagé avec », pour ne pas écrire deux fois à la même personne.

8. En Europe, au Royaume-Uni et au Canada, Knockador reconnaît les téléphones, codes postaux et adresses à la façon de chaque pays,
   lit les pages de contact et mentions légales dans la langue du pays (Impressum, Contatti, Yhteystiedot…) et les sites des mairies
   et offices de tourisme voisins. Des données officielles ajoutent des e-mails en Norvège, en Suisse, en Flandre,
   au Luxembourg, au Québec, en Ontario, en Colombie-Britannique, au Portugal, en Ombrie, en Lombardie, dans les Pouilles, au Pays basque,
   en Castille-et-León, dans la région de Valence, en Irlande, à Vienne, en Pologne et en Lettonie, et ajoutent des entreprises absentes des cartes.

Il respecte les fichiers `robots.txt` et ne relit pas un même site avant 30 jours, sauf demande. Sur le site d'une grande enseigne,
il ne lit que la page de chaque magasin, et ne garde que l'adresse de ce magasin : celle du siège n'est pas celle du commerce local.

## Installation

Il faut un serveur **ARM 64 bits** avec Docker.

### Avec Traefik

Pour un serveur où Traefik tourne déjà sur le réseau `web`, avec un certificat nommé `le`. Copiez
[`docker-compose.traefik.yml`](docker-compose.traefik.yml) (par exemple dans le Docker Manager de Hostinger) avec une seule
variable :

```
APP_HOST=knockador.mondomaine.com
```

### Sans Traefik

```bash
curl -O https://raw.githubusercontent.com/flocom/Knockador/main/docker-compose.yml
docker compose up -d
```

Knockador écoute sur `127.0.0.1:8790`. Reliez-y un tunnel Cloudflare ou un proxy HTTPS : l'application fonctionne sur
l'adresse qui l'ouvre, sans réglage. La variable `PORT` change le port si 8790 est déjà pris.

### Premier lancement

Lisez le code d'installation dans les journaux, ouvrez l'adresse de Knockador, saisissez ce code et choisissez un mot de passe.

```bash
docker compose logs
```

Mot de passe oublié :

```bash
docker compose exec knockador node launcher/launcher.mjs nouveau-code
```

## Mises à jour

Knockador cherche une nouvelle version sur GitHub toutes les 5 minutes et l'installe seul, sans accès à Docker. Il attend la
fin des recherches en cours. Si une version ne démarre pas après 3 essais, il remet la précédente avec ses données.

Pour publier une version, augmentez `version` dans `package.json` sur la branche `main` : GitHub lance les tests, puis publie.

Node.js et Alpine font partie de l'image. Pour les renouveler, reconstruisez-la de temps en temps :

```bash
docker compose build --pull && docker compose up -d
```

## À savoir

- Certaines entreprises restent sans contact : surtout les sociétés immobilières, les holdings et les indépendants sans enseigne.
- « À vérifier » signale un contact trouvé à la même adresse sous un autre nom : c'est souvent l'enseigne, parfois l'ancien occupant.
- Le lien « Voir sur Google Maps » ouvre l'entreprise dans votre navigateur. Knockador ne lit rien chez Google.
- Un site est dit disparu quand son nom de domaine n'existe plus, ou quand son accueil a été effacé (erreur 404 ou 410).
- Les fiches d'un même commerce sont réunies automatiquement. Un doublon peut rester si ni le nom, ni le téléphone, ni
  l'adresse ne les relie.
- Les entreprises opposées à l'usage commercial de leurs données sont masquées de la liste et de l'export, sauf demande.
- Une grande zone dense prend plusieurs minutes, car les services gratuits limitent le nombre d'appels.
- Certaines entreprises sont des personnes : leurs données relèvent du RGPD.
- Avant d'écrire à des professionnels, lisez [les règles de la CNIL](https://www.cnil.fr/fr/la-prospection-commerciale-par-courrier-electronique-sms-mms-et-automate-dappel) : un message en rapport avec leur métier, l'origine de l'adresse indiquée, et un moyen simple de refuser.

## Développement

Node.js 22.15 ou plus, sans aucune dépendance.

```bash
npm test
```

```bash
npm start
```

## Sources

[API Recherche d'entreprises](https://recherche-entreprises.api.gouv.fr/) (Licence Ouverte),
[liste des entreprises RGE](https://data.ademe.fr/datasets/liste-des-entreprises-rge-2) et
[annuaire de l'Agence Bio](https://opendata.agencebio.org/) (données publiques),
[Annuaire Santé](https://www.data.gouv.fr/datasets/annuaire-sante-extractions-des-donnees-en-libre-acces-des-professionnels-intervenant-dans-le-systeme-de-sante-rpps/),
[diagnostiqueurs immobiliers](https://www.data.gouv.fr/datasets/annuaire-des-diagnostiqueurs-immobiliers/) et
[annuaire de l'éducation](https://data.education.gouv.fr/explore/dataset/fr-en-annuaire-education/) (Licence Ouverte),
[annuaire de l'administration](https://www.data.gouv.fr/datasets/service-public-gouv-fr-annuaire-de-ladministration-base-de-donnees-locales/),
[hébergements classés](https://www.data.gouv.fr/datasets/hebergements-touristiques-classes-en-france/),
labels [Tourisme et Handicap](https://www.data.gouv.fr/datasets/etablissements-labellises-tourisme-et-handicap) et
[Destination d'excellence](https://www.data.gouv.fr/datasets/label-destination-dexcellence),
[commerces de Cap Atlantique](https://www.data.gouv.fr/datasets/liste-des-commerces-presents-sur-le-territoire-de-cap-atlantique-non-exhaustif),
établissements [Qualité Tourisme](https://www.data.gouv.fr/datasets/etablissements-labellises-qualite-tourisme),
[lieux culturels](https://www.data.gouv.fr/datasets/base-des-lieux-culturels-ouverts),
[tiers-lieux](https://www.data.gouv.fr/datasets/recensement-des-tiers-lieux-en-france-2023),
[écoles de danse](https://www.data.gouv.fr/datasets/annuaire-des-ecoles-de-danse-en-france),
[opérateurs funéraires](https://www.data.gouv.fr/datasets/6867d3be1c287bc7c192ce4d/),
[auto-écoles d'Île-de-France](https://www.data.gouv.fr/datasets/auto-ecoles-partenaires-du-cheque-permis-de-conduire), garages Delko,
Métropole de Lyon, [Mobilis](https://www.data.gouv.fr/datasets/annuaire-mobilis-acteurs-du-livre-et-de-la-lecture-en-pays-de-la-loire) (CC0),
associations de [Nantes](https://www.data.gouv.fr/datasets/liste-des-associations-evoluant-a-nantes-metropole),
d'[Orléans](https://www.data.gouv.fr/datasets/annuaire-des-associations-orleans),
d'[Angers](https://www.data.gouv.fr/datasets/annuaire-des-associations-angers) (ODbL) et de
[Lorient](https://www.data.gouv.fr/datasets/annuaire-local-des-associations-ville-de-lorient),
[clubs sportifs d'Occitanie](https://www.data.gouv.fr/datasets/annuaire-des-clubs-sportifs-inscrits-sur-le-portail-sport-de-la-region-occitanie),
[Acceslibre](https://www.data.gouv.fr/datasets/acceslibre/) et
[noms de domaine en .fr](https://www.afnic.fr/produits-services/services-associes/donnees-partagees/) (Licence Ouverte),
[Base nationale des commerces ouverte](https://opendata.koumoul.com/datasets/skhn9yvc0np-8k7n3u9jdng8), Koumoul, d'après
© les contributeurs d'OpenStreetMap (ODbL, ODC-By),
données touristiques et commerciales des [Pays de la Loire](https://data.paysdelaloire.fr/) (e-SPRIT, ODbL), du
[Pas-de-Calais](https://tourisme62.opendatasoft.com/), d'[Issy-les-Moulineaux](https://data.issy.com/) et
d'[Île-de-France](https://data.iledefrance.fr/) (Licence Ouverte), du [Centre-Val de Loire](https://data.centrevaldeloire.fr/) (ODbL),
[Overture Maps](https://docs.overturemaps.org/attribution/) (voir ses licences),
[Foursquare Open Source Places](https://opensource.foursquare.com/os-places/), © Foursquare Labs, Inc. (Apache 2.0), copie de
[Source Cooperative](https://source.coop/fused/fsq-os-places), [Common Crawl](https://commoncrawl.org/terms-of-use) (voir ses conditions),
[OpenStreetMap](https://www.openstreetmap.org/copyright) par Overpass, Photon et Nominatim (ODbL),
[Géoplateforme de l'IGN](https://geoservices.ign.fr/documentation/services/services-geoplateforme/geocodage) (Licence Ouverte),
registre [Enhetsregisteret](https://data.brreg.no/enhetsregisteret/api/docs/index.html) de Norvège (NLOD),
[répertoire des entreprises de Genève](https://sitg.ge.ch/jeudonnees/reg-entreprise-etablissement), Données SITG (accès libre avec mention),
[tourisme de Suisse orientale](https://opendata.ost.contentdesk.io/) (CC0, CC BY),
hébergements suisses de [discover.swiss](https://discover.swiss/) par l'[Open Data Hub](https://opendatahub.com/) (CC BY, CC0),
[tourisme du Québec](https://www.donneesquebec.ca/), SIT Québec (CC BY 4.0),
[Kitchener](https://open-kitchenergis.opendata.arcgis.com/), [Port Moody](https://www.portmoody.ca/opendatatou) et
[Colombie-Britannique](https://openmaps.gov.bc.ca/) (licence de gouvernement ouvert de chaque éditeur),
médecins d'[Irlande](https://www.hse.ie/) et pharmacies de [Vienne](https://data.wien.gv.at/) (CC BY 4.0),
[base touristique du Luxembourg](https://data.public.lu/fr/datasets/base-de-donnees-nationale-des-attractions-touristiques-national-database-of-tourism-attractions/) (CC BY),
[hébergements de Flandre](https://toerismevlaanderen.be/nl/cijfers/open-data), Toerisme Vlaanderen (utilisables sans inscription),
[Régie du bâtiment du Québec](https://www.donneesquebec.ca/recherche/dataset/licencesactives) (CC BY 4.0),
[Turismo de Portugal](https://geo.turismodeportugal.pt/) (CC BY 4.0), [Ombrie](https://dati.regione.umbria.it/) (CC BY),
[Lombardie](https://www.dati.lombardia.it/) (CC0, CC BY, IODL 2.0), [Pouilles](https://www.dati.puglia.it/) (CC BY 4.0),
[Castille-et-León](https://datosabiertos.jcyl.es/), Junta de Castilla y León (CC BY 4.0), [Euskadi](https://opendata.euskadi.eus/) (CC BY 4.0),
[Generalitat Valenciana](https://dadesobertes.gva.es/) (CC BY), pharmacies de [Pologne](https://dane.gov.pl/pl/dataset/1925) (CC BY 4.0) et de
[Lettonie](https://dati.zva.gov.lv/) (données ouvertes),
[Leaflet](https://leafletjs.com/) (BSD-2).

## Licence

Knockador est publié sous [licence MIT](LICENSE). Les données récupérées gardent la licence de chaque source.
