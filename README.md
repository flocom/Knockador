# Knockador

Knockador liste les entreprises autour d'un lieu, dans le rayon de votre choix (de 100 m à 50 km). Les résultats
s'affichent sur une carte et dans une liste à filtrer, puis s'exportent en CSV pour Excel.

- **En France** : toutes les entreprises ouvertes du registre officiel, avec activité, adresse, SIRET et effectif.
- **Partout dans le monde** : les commerces, bureaux et artisans d'OpenStreetMap, avec téléphone, e-mail et site
  quand ils y sont renseignés. En France, ces contacts complètent le registre.

Aucune clé d'API et aucun fichier `.env` ne sont nécessaires.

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

- Le registre ne donne ni téléphone ni e-mail. Un contact n'apparaît que si OpenStreetMap le connaît et que le nom correspond.
- En France, un même commerce peut figurer deux fois si son enseigne diffère de sa raison sociale.
- Les entreprises opposées à l'usage commercial de leurs données sont masquées de la liste et de l'export, sauf demande.
- Une grande zone dense prend plusieurs minutes, car les services gratuits limitent le nombre d'appels.
- Certaines entreprises sont des personnes : leurs données relèvent du RGPD.

## Développement

Node.js 22.13 ou plus, sans aucune dépendance.

```bash
npm test
```

```bash
npm start
```

## Sources

[API Recherche d'entreprises](https://recherche-entreprises.api.gouv.fr/) (Licence Ouverte),
[OpenStreetMap](https://www.openstreetmap.org/copyright) par Overpass et Photon (ODbL),
[Leaflet](https://leafletjs.com/) (BSD-2).
