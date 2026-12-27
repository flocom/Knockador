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

## D'où viennent les contacts

1. Overture Maps et OpenStreetMap, dans le monde entier.
2. En France, les annuaires officiels des artisans RGE (ADEME) et des professionnels bio (Agence Bio).
3. Les sites des entreprises : Knockador lit l'accueil, la page de contact et les mentions légales quand il manque un
   téléphone ou un e-mail. La liste est utilisable pendant ce temps.

Il respecte les fichiers `robots.txt`, ne relit pas un même site avant 30 jours et ne lit pas les sites des grandes enseignes,
dont les contacts ne sont pas ceux du commerce local.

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
- Un site est dit disparu quand son nom de domaine n'existe plus.
- En France, un même commerce peut figurer deux fois si son enseigne diffère de sa raison sociale.
- Les entreprises opposées à l'usage commercial de leurs données sont masquées de la liste et de l'export, sauf demande.
- Une grande zone dense prend plusieurs minutes, car les services gratuits limitent le nombre d'appels.
- Certaines entreprises sont des personnes : leurs données relèvent du RGPD.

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
[Overture Maps](https://docs.overturemaps.org/attribution/) (voir ses licences),
[OpenStreetMap](https://www.openstreetmap.org/copyright) par Overpass et Photon (ODbL),
[Leaflet](https://leafletjs.com/) (BSD-2).

## Licence

Knockador est publié sous [licence MIT](LICENSE). Les données récupérées gardent la licence de chaque source.
