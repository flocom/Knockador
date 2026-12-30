<p align="center"><img src="public/icon.svg" alt="Knockador logo" width="96"></p>

<h1 align="center">Knockador</h1>

<p align="center"><strong>Self-hosted local business finder: list the companies within a radius of any place, with their phone numbers, emails and websites.</strong></p>

<p align="center">
<a href="https://github.com/flocom/Knockador/actions/workflows/ci.yml"><img src="https://github.com/flocom/Knockador/actions/workflows/ci.yml/badge.svg" alt="CI status"></a>
<img src="docs/badge-docker.svg" alt="Docker image for linux/arm64">
<img src="docs/badge-api-key.svg" alt="No API key required">
</p>

<p align="center">English · <a href="README.fr.md">Français</a></p>

**Knockador is a self-hosted lead generation tool that finds local businesses around an address and collects
the ways to contact them.** Pick a place anywhere in the world and a radius from 100 m to 50 km. You get a map and a
filterable list with phone numbers, emails, websites, social profiles and contact pages, ready to export to CSV. It
uses open data, needs no API key and runs in a single Docker container on your own ARM server.

![Knockador screenshot: map and list of businesses around Montréal, with phone, email and website filters](docs/screenshot.jpg)

<p align="center"><em>Sample data: the businesses shown are invented. The interface is available in English and French.</em></p>

- [What it is for](#what-it-is-for)
- [Features](#features)
- [How it works](#how-it-works)
- [Quick start](#quick-start)
- [Results you can expect](#results-you-can-expect)
- [Privacy and responsible use](#privacy-and-responsible-use)
- [FAQ](#faq)
- [Development](#development)
- [Data sources](#data-sources)

## What it is for

- **Web agencies and freelancers** looking for local businesses that have no website, or whose website is gone.
- **Sales teams** building a B2B prospect list for one town, street or trade.
- **Door-to-door and field sales** planning a round by distance from a starting point.
- **Local market research**: how many restaurants, plumbers or dentists are there within 2 km?

## Features

- **Radius search anywhere.** Type an address or a city, click on the map, or use your current position.
- **Contact details.** Phone numbers, emails, website, Facebook, Instagram, LinkedIn, WhatsApp and contact page.
- **Businesses without a website.** One filter shows them. It includes companies whose domain name no longer exists or
  whose home page has been deleted.
- **Complete company register in France.** Every open establishment in the official register, with SIRET number,
  activity code, address and headcount.
- **Duplicates merged automatically.** The same shop listed twice, under two names or by several sources, becomes one entry.
- **Trade filters.** 19 sectors, from construction to health, plus free text search.
- **Import.** Complete a list with contacts you already have, from a CSV or JSON file. Lines are matched by company number,
  social page, phone number, name and place, and new websites are read for emails.
- **Email target.** Say how many businesses with an email you want: Knockador widens the radius by itself, up to 20 km, until it
  has them. You can stop it at any time and use the list meanwhile.
- **No dead addresses.** An email is removed when its domain no longer exists or refuses all mail. Only the DNS is asked, no mail
  server is contacted, and no address is ever guessed.
- **One business at a time.** A button on each entry reads its website, or looks for one, and the web archives right away, then
  shows what it found. Below, paste the text of a page you opened yourself, such as its Facebook page: Knockador picks out the
  email, phone number and website, and you choose what to add. Ready-made web searches (by name, by phone number, for its
  Facebook page) open in your browser: paste the whole results page, and the address in the business's name comes first.
  Filters list the businesses without an email, and those
  that have a contact form or a Facebook page to open.
- **Settings.** Choose which data sources are used, whether company websites are read, and the default radius.
- **CSV export.** Opens directly in Excel, LibreOffice or Google Sheets, and can be imported into a CRM.
- **No API key, no `.env` file.** No Google Maps account, no Redis, no Postgres. SQLite only.
- **Automatic updates.** New GitHub releases are installed within minutes, with rollback if a version does not start.
- **Private by default.** One password protects the app. Your searches stay on your server.

## How it works

```mermaid
flowchart LR
  P[Place + radius] --> L[Business list]
  R[French company register] --> L
  O[Overture Maps] --> L
  M[OpenStreetMap] --> L
  F[Foursquare Open Source Places] --> C
  A[French official directories] --> L
  T[Regional tourism data] --> C
  L --> W[Company websites]
  W --> C[Phones, emails, social profiles]
  X[Common Crawl web archives] --> C
  L --> C
  C --> E[Map, filters, CSV export]
```

1. **It builds the list** from several open databases and merges the entries that describe the same business, by
   company number, name, phone number or street address.
2. **It fills in missing contacts** by reading the company's own website: home page, contact page, legal notice, then
   other likely pages. It understands WordPress, Shopify, PrestaShop, Wix, Joomla, TYPO3, JavaScript sites and the usual ways
   of writing an address in code. When no website is known, it looks for one and keeps it only if the phone number, company
   number or address matches. It tries the business's other names too, such as the name in its Facebook page link. When the
   known website shows no email, it checks the sites it links to and looks for a better one. In France, it also compares each name with the list of all .fr domain names, and looks up the company number and phone number in an
   open database of French shops, which may list its website or email. In Europe and Canada, it looks for the
   business on the websites of nearby town halls and tourist offices, including the shop and association directories they
   publish. For a chain, it reads each shop's own page and keeps the address written next to that shop's phone number. You can
   already use the list while this runs. When a source does not answer, the search runs again by itself a little later.
3. **It looks in the past.** Many websites replaced their email with a form, or no longer respond. Knockador finds the address
   they used to publish in the Common Crawl web archives and in Foursquare's open data, and keeps it only if its domain still
   receives mail. It takes only addresses of a service (contact@…) or made of the business's own name, and never uses the archives of a
   website that refuses robots.
4. **It asks next door.** Two shops with one owner, or the lawyers of one firm, often answer the same phone. When only one of
   them has an email, the other gets it too, marked "Email shared with" so that nobody is written to twice.
5. **It flags what is uncertain.** A contact found at the same address under another name is marked "To check".

Knockador reads only the few megabytes of map data that cover your area. For searches in France, it also downloads two
national directories and the list of .fr domain names once a month (about 330 MB), and keeps about 30 MB of them.

## Quick start

You need Docker on a **64-bit ARM server** (linux/arm64), such as an ARM VPS.

```bash
curl -O https://raw.githubusercontent.com/flocom/Knockador/main/docker-compose.yml
docker compose up -d
docker compose logs
```

The logs show a setup code. Open Knockador, enter the code and choose a password.

Knockador listens on `127.0.0.1:8790`. Put a Cloudflare Tunnel or any HTTPS reverse proxy in front of it. It works on
whatever URL opens it, with nothing to configure. Set `PORT` if 8790 is already in use.

### With Traefik

If Traefik already runs on a Docker network named `web` with a certificate resolver named `le`, use
[`docker-compose.traefik.yml`](docker-compose.traefik.yml) with a single variable:

```
APP_HOST=knockador.example.com
```

### Change the password

Open **Settings**. Changing the password signs out your other devices.

### Forgotten password

```bash
docker compose exec knockador node launcher/launcher.mjs new-code
```

### Automatic updates

Knockador checks GitHub every 5 minutes and updates itself without access to the Docker socket. It waits for running
searches to finish. If a new version fails to start three times, the previous one comes back with its data.

Node.js and Alpine Linux are part of the image. Rebuild it from time to time to refresh them:

```bash
docker compose build --pull && docker compose up -d
```

## Results you can expect

Measured with version 1.1 in December 2026:

| Area | Radius | Businesses | With phone | With email |
| --- | --- | --- | --- | --- |
| Saint-Malo, France | 700 m | 1,821 | 688 | 330 |
| Geneva, Switzerland | 300 m | 1,502 | 1,181 | 538 |
| Montréal, Canada | 250 m | 451 | 372 | 124 |

These searches took from 23 seconds to a minute and a half. A large, dense area takes longer, because the free public
services limit the number of requests.

Coverage is lower in France because the list also holds every registered company, including holdings, property companies
and sole traders who publish no contact details.

## Privacy and responsible use

- In France, companies that object to commercial use of their data are hidden from the list and the export by default.
- Knockador follows `robots.txt`, identifies itself, reads at most about fifteen pages per site, and does not read a site again for
  30 days unless you ask for it.
- Some entries are sole traders, so their details are personal data. If you contact people in the European Union, GDPR
  and local rules on cold calling and email apply to you. In France, read [the CNIL rules](https://www.cnil.fr/fr/la-prospection-commerciale-par-courrier-electronique-sms-mms-et-automate-dappel)
  first: a message related to their trade, the source of the address, and a simple way to refuse.

## FAQ

### How do I find businesses without a website near me?

Search around your address, tick **No website** and choose **Reachable** in the contact filter. The list then shows only businesses that have no website but do have a phone number, an email or a social profile.

### Is Knockador a Google Maps scraper?

No. It reads nothing from Google Maps or the Google Places API. It relies on open data and on the public websites of the
companies, so you can keep and export your lists. Each business also has a **View on Google Maps** link that opens it in your
own browser, handy when no contact was found. Each source has its own license: see [Data sources](#data-sources).

### Do I need an API key or a paid subscription?

No. Every source is free and works without a key. You only pay for your own server.

### Which countries does it cover?

All of them, through Overture Maps and OpenStreetMap. In Europe, the United Kingdom and Canada, Knockador also knows the local
way of writing phone numbers, postcodes and addresses, reads contact and legal pages in the local language (Impressum, Contatti,
Yhteystiedot…), and looks at the websites of nearby town halls and tourist offices. Official open data adds emails in France,
Norway, Switzerland, Flanders, Luxembourg, Québec, Ontario, British Columbia, Portugal, Umbria, Lombardy, Puglia, the Basque
Country, Castile and León, the Valencian Community, Ireland, Vienna, Poland and Latvia, and adds businesses missing from the maps. Coverage depends on how well the area is described in the open databases.

### Where do the phone numbers and emails come from?

From Overture Maps, OpenStreetMap, Foursquare's open data, the companies' own websites, their public web archives and, in France, official directories: renovation contractors
(RGE), organic businesses, health professionals, property inspectors, schools, public services and the tourism data
published by some regions. Town hall and tourist office
websites are used too. Knockador never invents an address such as
contact@company.com.

### Can it find the email of a business that has no website?

Sometimes. Open databases and official French directories publish emails for businesses without a website, and Knockador uses
them. Many small companies publish no email anywhere, and those stay without one.

### Does Knockador read Facebook pages?

No. Facebook does not allow automated collection. Part of what Meta publishes itself about business pages is in Overture Maps,
which Knockador reads. For the rest, you open the page in your own browser, copy its text and paste it into the
entry; Knockador extracts the contacts. The text itself is not stored. What you add is kept when you refresh the search, and
you can remove it.

### Can I export the leads to Excel or a CRM?

Yes. The CSV export follows the filters on screen. It has 22 columns, including phone, email, website, social profiles,
address, distance, activity and coordinates. Columns are in English or French, like the interface.

### Can I add contacts from another tool or a data provider?

Yes. Open a search and choose **Import**. Knockador recognises common column names in English and French, such as name,
phone, email, website, address, SIRET, latitude and longitude. Imported contacts are kept when you refresh the search. You
are responsible for having the right to use the data you import.

### How large can the search area be?

The radius goes from 100 m to 50 km. A list holds up to 60,000 businesses, and Knockador tells you when an area is too dense
to be complete.

### Does it run on Intel or AMD servers?

No. The Docker image is built and tested for linux/arm64 only.

### Is the interface available in English?

Yes, in English and French. Knockador follows the language of your browser, and a menu lets you change it. Business names, addresses and contact details appear as published by each source.

## Development

Node.js 22.15 or later, with no npm dependencies.

```bash
npm test
```

```bash
npm start
```

To publish a release, raise `version` in `package.json` on `main`. GitHub Actions runs the tests on ARM, then publishes it,
and every installation picks it up.

## Data sources

| Source | Used for | License |
| --- | --- | --- |
| [Overture Maps Places](https://docs.overturemaps.org/attribution/) | Businesses and contacts worldwide | See Overture's attribution page |
| [Foursquare Open Source Places](https://opensource.foursquare.com/os-places/), copy hosted by [Source Cooperative](https://source.coop/fused/fsq-os-places) | Websites and emails of businesses already found, February 2025 edition | Apache 2.0, © Foursquare Labs, Inc. |
| [Common Crawl](https://commoncrawl.org/terms-of-use) | Emails that websites used to publish | See Common Crawl's terms of use |
| [OpenStreetMap](https://www.openstreetmap.org/copyright), through Overpass, Photon and Nominatim | Businesses, contacts, place search, map | ODbL |
| [Géoplateforme, IGN](https://geoservices.ign.fr/documentation/services/services-geoplateforme/geocodage) | Postcodes and place search in France | Licence Ouverte |
| [Recherche d'entreprises](https://recherche-entreprises.api.gouv.fr/) | Official French company register | Licence Ouverte |
| [RGE companies, ADEME](https://data.ademe.fr/datasets/liste-des-entreprises-rge-2) | Certified renovation contractors in France | Licence Ouverte |
| [Agence Bio](https://opendata.agencebio.org/) | Organic businesses in France | French open data |
| [Annuaire Santé](https://www.data.gouv.fr/datasets/annuaire-sante-extractions-des-donnees-en-libre-acces-des-professionnels-intervenant-dans-le-systeme-de-sante-rpps/) | Health professionals in France | Licence Ouverte |
| [Property inspectors directory](https://www.data.gouv.fr/datasets/annuaire-des-diagnostiqueurs-immobiliers/) | Certified property inspectors in France | Licence Ouverte |
| [Public services directory, DILA](https://www.data.gouv.fr/datasets/service-public-gouv-fr-annuaire-de-ladministration-base-de-donnees-locales/) | Public services and town halls in France | Licence Ouverte |
| [Classified accommodation, Atout France](https://www.data.gouv.fr/datasets/hebergements-touristiques-classes-en-france/) | Hotel and campsite websites in France | Licence Ouverte |
| [Tourisme et Handicap](https://www.data.gouv.fr/datasets/etablissements-labellises-tourisme-et-handicap) and [Destination d'excellence](https://www.data.gouv.fr/datasets/label-destination-dexcellence) labels | Emails of tourism businesses in France | Licence Ouverte, as stated on the [ministry's portal](https://data.economie.gouv.fr/) |
| [Shops of Cap Atlantique](https://www.data.gouv.fr/datasets/liste-des-commerces-presents-sur-le-territoire-de-cap-atlantique-non-exhaustif) | Shops around La Baule and Guérande | Licence Ouverte |
| [Qualité Tourisme establishments](https://www.data.gouv.fr/datasets/etablissements-labellises-qualite-tourisme), [cultural venues](https://www.data.gouv.fr/datasets/base-des-lieux-culturels-ouverts), [shared workspaces](https://www.data.gouv.fr/datasets/recensement-des-tiers-lieux-en-france-2023), [dance schools](https://www.data.gouv.fr/datasets/annuaire-des-ecoles-de-danse-en-france) | Campsites, hotels, wine cellars, museums, cinemas, coworking spaces and schools in France | Licence Ouverte |
| [Licensed funeral directors](https://www.data.gouv.fr/datasets/6867d3be1c287bc7c192ce4d/), Ministry of the Interior | Contacts of funeral businesses in France | Public data |
| Local lists on data.gouv.fr: [driving schools in Île-de-France](https://www.data.gouv.fr/datasets/auto-ecoles-partenaires-du-cheque-permis-de-conduire), [Mobilis](https://www.data.gouv.fr/datasets/annuaire-mobilis-acteurs-du-livre-et-de-la-lecture-en-pays-de-la-loire), Delko garages, Métropole de Lyon, associations of [Nantes](https://www.data.gouv.fr/datasets/liste-des-associations-evoluant-a-nantes-metropole), [Orléans](https://www.data.gouv.fr/datasets/annuaire-des-associations-orleans), [Angers](https://www.data.gouv.fr/datasets/annuaire-des-associations-angers) and [Lorient](https://www.data.gouv.fr/datasets/annuaire-local-des-associations-ville-de-lorient), [sports clubs in Occitanie](https://www.data.gouv.fr/datasets/annuaire-des-clubs-sportifs-inscrits-sur-le-portail-sport-de-la-region-occitanie) | Contacts of these businesses and associations | Licence Ouverte, CC0, ODbL (Angers) |
| [Acceslibre](https://www.data.gouv.fr/datasets/acceslibre/) | Websites of places open to the public in France | Licence Ouverte |
| [Base Nationale des Commerces Ouverte](https://opendata.koumoul.com/datasets/skhn9yvc0np-8k7n3u9jdng8), Koumoul, from © OpenStreetMap contributors | Websites and emails of businesses with the same company number or phone number, in the same town | ODbL, ODC-By |
| [Pays de la Loire tourism data](https://data.paysdelaloire.fr/), e-SPRIT | Restaurants, activities and accommodation in this region | ODbL |
| [Pas-de-Calais tourism data](https://tourisme62.opendatasoft.com/), Pas-de-Calais tourist board | Shops, restaurants, craftspeople and accommodation in this department | Licence Ouverte |
| [Issy-les-Moulineaux](https://data.issy.com/), [Île-de-France](https://data.iledefrance.fr/) and [Centre-Val de Loire](https://data.centrevaldeloire.fr/) portals | Shops, local producers and cultural venues | Licence Ouverte, ODbL |
| [Enhetsregisteret, Brønnøysund Register Centre](https://data.brreg.no/enhetsregisteret/api/docs/index.html) | Contacts declared by companies in Norway, sole traders excluded | NLOD |
| [Business register of the canton of Geneva](https://sitg.ge.ch/jeudonnees/reg-entreprise-etablissement), Données SITG | Contacts of businesses in Geneva | Free access, with attribution |
| [Tourism data of eastern Switzerland](https://opendata.ost.contentdesk.io/) | Restaurants and accommodation | CC0, CC BY |
| [National tourism database, Luxembourg](https://data.public.lu/fr/datasets/base-de-donnees-nationale-des-attractions-touristiques-national-database-of-tourism-attractions/) | Restaurants, accommodation and venues in Luxembourg | CC BY |
| [Lodging register, Toerisme Vlaanderen](https://toerismevlaanderen.be/nl/cijfers/open-data) | Hotels, B&Bs and campsites in Flanders | Open data, usable without registration |
| [Licensed contractors, Régie du bâtiment du Québec](https://www.donneesquebec.ca/recherche/dataset/licencesactives) | Construction companies in Québec | CC BY 4.0 |
| [Turismo de Portugal](https://geo.turismodeportugal.pt/) | Accommodation and activities in Portugal | CC BY 4.0 |
| [discover.swiss](https://discover.swiss/), through the [Open Data Hub](https://opendatahub.com/) | Accommodation in all of Switzerland | CC BY, CC0 |
| [Québec tourism data](https://www.donneesquebec.ca/), SIT Québec | Restaurants, hotels, campsites, culture and leisure in Québec | CC BY 4.0 |
| [Kitchener](https://open-kitchenergis.opendata.arcgis.com/), [Port Moody](https://www.portmoody.ca/opendatatou) and [British Columbia](https://openmaps.gov.bc.ca/) lists | Business directories, pharmacies and Indigenous businesses | Contains information licensed under the Open Government Licence of each publisher |
| [Junta de Castilla y León](https://datosabiertos.jcyl.es/) | Bars, restaurants, accommodation and travel agencies | CC BY 4.0 |
| [Pugliapromozione](https://www.dati.puglia.it/) | Hotels, restaurants, travel agencies and beaches in Puglia | CC BY 4.0 |
| [Health Service Executive](https://www.hse.ie/), [Stadt Wien](https://data.wien.gv.at/) | Family doctors in Ireland, pharmacies in Vienna | CC BY 4.0 |
| [Regione Umbria](https://dati.regione.umbria.it/), [Regione Lombardia](https://www.dati.lombardia.it/) | Accommodation in Umbria; farm stays, nurseries, care homes and training centres in Lombardy | CC BY, CC0, IODL 2.0 |
| [Open Data Euskadi](https://opendata.euskadi.eus/), [Generalitat Valenciana](https://dadesobertes.gva.es/) | Restaurants, accommodation and travel agencies | CC BY 4.0, CC BY |
| [Pharmacies in Poland](https://dane.gov.pl/pl/dataset/1925), [pharmacies in Latvia](https://dati.zva.gov.lv/) | Contacts of pharmacies | CC BY 4.0, public open data |
| [.fr domain names, Afnic](https://www.afnic.fr/produits-services/services-associes/donnees-partagees/) | Finding company websites in France | Licence Ouverte |
| [Education directory](https://data.education.gouv.fr/explore/dataset/fr-en-annuaire-education/) | Schools in France | Licence Ouverte |

English names of French activity codes come from the [NACE Rev. 2 classification](https://ec.europa.eu/eurostat/web/nace) (Eurostat).
The map uses [Leaflet](https://leafletjs.com/) (BSD-2-Clause).

## License

Knockador is released under the [MIT License](LICENSE). The data it collects keeps the license of each source.
