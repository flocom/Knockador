// Deux langues. Le texte français sert de clé ; {x} est remplacé par une valeur.
const EN = {
  // Accès
  'Code d’installation': 'Setup code', 'Mot de passe': 'Password', 'Langue': 'Language', 'Créer l’accès': 'Create access', 'Se connecter': 'Sign in', 'Se déconnecter': 'Sign out',
  'Premier lancement : saisissez le code affiché dans les journaux du conteneur, puis choisissez un mot de passe de 10 caractères ou plus.': 'First launch: enter the code shown in the container logs, then choose a password of at least 10 characters.',
  'Saisissez votre mot de passe.': 'Enter your password.',
  'Un mot de passe est déjà choisi.': 'A password has already been set.', 'Choisissez un mot de passe d’au moins 10 caractères.': 'Choose a password of at least 10 characters.',
  'Aucun mot de passe n’est encore choisi.': 'No password has been set yet.', 'Mot de passe illisible.': 'The password could not be read.', 'Mot de passe incorrect.': 'Wrong password.',
  'Trop d’essais. Réessayez dans 15 minutes.': 'Too many attempts. Try again in 15 minutes.', 'Ce code n’est pas le bon.': 'That code is not correct.', 'Connectez-vous.': 'Please sign in.',
  // Formulaire
  'Autour de': 'Around', 'Adresse, ville ou lieu': 'Address, city or place', 'Ma position': 'My location', 'Utiliser ma position': 'Use my location', 'Ou cliquez sur la carte.': 'Or click on the map.',
  'Rayon': 'Radius', 'Activités': 'Sectors', 'toutes': 'all', '{n} choisie': '{n} selected', '{n} choisies': '{n} selected', 'Chercher les entreprises': 'Find businesses',
  'Votre navigateur ne donne pas votre position.': 'Your browser does not share your location.', 'Position refusée ou introuvable. Saisissez une adresse.': 'Location denied or unavailable. Enter an address.',
  'Lieu introuvable. Précisez la ville ou le pays.': 'Place not found. Add the city or the country.', 'Indiquez un lieu ou cliquez sur la carte.': 'Enter a place or click on the map.',
  'Agrandir': 'Zoom in', 'Réduire': 'Zoom out',
  // Recherches
  'Mes recherches': 'My searches', 'Aucune recherche pour l’instant.': 'No searches yet.', 'Supprimer': 'Delete', 'Supprimer la recherche {name}': 'Delete the search {name}', 'Supprimer la recherche « {name} » et sa liste ?': 'Delete the search “{name}” and its list?',
  'en attente': 'waiting', '{n} trouvées…': '{n} found…', 'recherche en cours…': 'searching…', '{list}, contacts en cours…': '{list}, finding contacts…', 'échec': 'failed',
  '{n} entreprise': '{n} business', '{n} entreprises': '{n} businesses', '{place}, {radius} autour': '{place}, within {radius}',
  'En attente de la recherche précédente…': 'Waiting for the previous search…', 'Recherche en cours…': 'Searching…', 'Recherche en cours : {n} trouvées…': 'Searching: {n} found…', 'Recherche en cours : {n} trouvées ({p} %)…': 'Searching: {n} found ({p}%)…',
  '{n} sur {list}': '{n} of {list}', '{n} masquées car elles refusent la prospection.': '{n} hidden because they opted out of marketing.',
  '{r} joignables : {p} avec téléphone, {e} avec e-mail. {s} sans site web.': '{r} reachable: {p} with phone, {e} with email. {s} without a website.',
  'Lecture des sites pour trouver d’autres contacts. Vous pouvez déjà utiliser la liste.': 'Reading websites to find more contacts. You can already use the list.',
  'Lecture des sites pour trouver d’autres contacts : {n} sur {all}. Vous pouvez déjà utiliser la liste.': 'Reading websites to find more contacts: {n} of {all}. You can already use the list.',
  'Actualiser': 'Refresh', 'Exporter en CSV': 'Export to CSV', 'Importer': 'Import', 'Compléter la liste avec un fichier CSV ou JSON de contacts': 'Complete the list with a CSV or JSON file of contacts', 'Fichier importé': 'Imported file',
  'Import : {a} complétées, {b} ajoutées, {c} sans correspondance dans cette zone.': 'Import: {a} completed, {b} added, {c} with no match in this area.',
  'Aucune entreprise reconnue dans ce fichier. Il faut une colonne de nom et au moins un contact.': 'No business recognised in this file. It needs a name column and at least one contact.', 'Attendez la fin de la recherche en cours.': 'Wait for the current search to finish.',
  // Filtres et liste
  'Filtrer : nom, activité, rue, SIRET': 'Filter: name, activity, street, SIRET', 'Filtrer la liste': 'Filter the list', 'Activité': 'Activity', 'Toutes les activités': 'All sectors', 'Contact': 'Contact',
  'Avec ou sans contact': 'Any contact status', 'Joignables': 'Reachable', 'Avec téléphone': 'With phone', 'Avec e-mail': 'With email', 'Sans site web': 'No website', 'Avec salariés': 'With employees',
  'Inclure celles qui refusent la prospection': 'Include those that opted out of marketing', 'Entreprises qui se sont opposées à l’usage commercial de leurs données': 'Companies that object to commercial use of their data',
  'Entreprise': 'Business', 'Adresse': 'Address', 'Salariés': 'Employees', 'Distance': 'Distance', 'Afficher plus ({n} restantes)': 'Show more ({n} left)',
  'Aucune entreprise ne correspond à ces filtres.': 'No business matches these filters.', 'Aucune entreprise trouvée. Agrandissez le rayon ou choisissez d’autres activités.': 'No business found. Increase the radius or choose other sectors.',
  'Page de contact': 'Contact page', 'Voir sur Google Maps': 'View on Google Maps', 'À vérifier : « {name} » à la même adresse': 'To check: “{name}” at the same address', 'Aussi connue comme « {name} »': 'Also known as “{name}”',
  'E-mail partagé avec': 'Email shared with', 'E-mail partagé avec « {name} »': 'Email shared with “{name}”',
  // Objectif d'e-mails
  'Entreprises avec e-mail voulues': 'Businesses with an email you want', 'Facultatif, par exemple 500': 'Optional, for example 500', 'Le rayon s’élargit tout seul jusqu’à les trouver, 20 km au plus.': 'The radius widens by itself until it finds them, up to 20 km.', 'Ne plus élargir': 'Stop widening',
  'Objectif : {n} entreprises avec e-mail sur {goal}. Le rayon passe à {km} km.': 'Target: {n} businesses with an email out of {goal}. The radius becomes {km} km.', 'Objectif atteint : {n} entreprises avec e-mail.': 'Target reached: {n} businesses with an email.',
  'Élargissement arrêté : {n} entreprises avec e-mail.': 'Widening stopped: {n} businesses with an email.', 'La recherche plus large a échoué : {e}.': 'The wider search failed: {e}.', 'Plus loin, la zone est trop dense pour être lue en entier.': 'Further out, the area is too dense to be read in full.', 'La recherche plus large a trouvé moins d’e-mails ({n} au lieu de {had}) : une base n’a sans doute pas répondu. Actualisez plus tard.': 'The wider search found fewer emails ({n} instead of {had}): a source probably did not respond. Refresh later.', 'annuaires': 'directories',
  'La recherche plus large n’a pas abouti, sans réponse de : {sources}.': 'The wider search did not succeed, no response from: {sources}.',
  'Objectif non atteint : {n} entreprises avec e-mail sur {goal}. Le rayon n’a pas été élargi davantage.': 'Target not reached: {n} businesses with an email out of {goal}. The radius was not widened further.',
  // Une seule entreprise
  'Sans e-mail': 'Without email', 'Sans e-mail, avec formulaire de contact': 'Without email, with a contact form', 'Sans e-mail, avec page Facebook': 'Without email, with a Facebook page', 'Chercher l’e-mail': 'Find the email', 'Compléter': 'Add contacts',
  'Lecture par Knockador': 'Read by Knockador', 'Relire': 'Read again', 'Page que vous ouvrez vous-même': 'A page you open yourself',
  'Knockador ne lit pas Facebook ni Google Maps à votre place : ils l’interdisent. Ouvrez la page, sélectionnez tout, copiez, puis revenez coller ici.': 'Knockador does not read Facebook or Google Maps for you: they do not allow it. Open the page, select all, copy, then come back and paste here.',
  'Coller le texte copié': 'Paste the copied text', 'Ou collez ici le texte de la page, ou juste une adresse e-mail': 'Or paste the text of the page here, or just an email address', 'Texte copié': 'Copied text',
  'Suivante sans e-mail': 'Next without email', 'Retirer': 'Remove', 'Aucun contact pour l’instant.': 'No contact yet.', 'Son site': 'Its website',
  'Son adresse est peut-être ailleurs : annuaire, mairie, association de commerçants. Ces recherches s’ouvrent dans Google ; copiez toute la page de résultats, Knockador repère l’adresse à son nom.': 'Its address may be elsewhere: a directory, the town hall, a shopkeepers’ association. These searches open in Google; copy the whole results page and Knockador spots the address in its name.',
  'Son nom et « e-mail »': 'Its name and “email”', 'Son téléphone': 'Its phone number', 'Sa page Facebook': 'Its Facebook page', 'À son nom': 'In its name', 'À vérifier': 'To check',
  'Lecture en cours, jusqu’à une minute…': 'Reading, up to a minute…', 'Trouvé : {list}.': 'Found: {list}.', 'Rien de nouveau.': 'Nothing new.', 'Trouvé dans ce texte :': 'Found in this text:',
  'Tout ce que contient ce texte est déjà sur la fiche.': 'Everything in this text is already listed.', 'Aucun e-mail, téléphone ou site dans ce texte.': 'No email, phone number or website in this text.',
  'Ajouter à la fiche': 'Add to this business', 'Ajouté à la fiche.': 'Added to this business.', 'Ajout à la main': 'Added by hand', 'Données régionales': 'Regional data',
  'La lecture prend trop de temps : elle s’est arrêtée avant la fin.': 'Reading takes too long, so it stopped before the end.',
  'Son site est celui d’une enseigne nationale : ses contacts ne sont pas ceux de ce lieu.': 'Its website belongs to a national chain, so the contacts there are not those of this place.',
  'Son site ne répond pas pour l’instant.': 'Its website is not responding right now.', 'Son site n’existe plus.': 'Its website is gone.', 'Son site a été relu.': 'Its website was read again.',
  'Son site refuse la lecture automatique : ouvrez-le et copiez son texte ci-dessous.': 'Its website refuses automated reading: open it and copy its text below.',
  'Son site a été relu : il n’affiche aucun e-mail.': 'Its website was read again: it shows no email.', 'Son site a été trouvé.': 'Its website was found.', 'Aucun site à son nom n’a été trouvé.': 'No website in its name was found.',
  'Son e-mail vient des archives du web : il peut être ancien.': 'Its email comes from the web archives, so it may be old.', 'Rien non plus dans les archives du web.': 'Nothing in the web archives either.',
  'Trop de lectures en même temps. Réessayez dans un instant.': 'Too many readings at once. Try again in a moment.', 'Aucun contact valable à ajouter.': 'No valid contact to add.', 'Cette entreprise n’est plus dans la liste.': 'This business is no longer in the list.',
  'Refuse la prospection': 'Opted out of marketing', 'Son site n’existe plus': 'Its website is gone',
  'Version {v} · Données : Recherche d’entreprises (data.gouv.fr), ADEME, Agence Bio, Annuaire Santé, Acceslibre, Koumoul, Données SITG, registres et portails publics de plusieurs pays, © OpenStreetMap, Overture Maps, Foursquare': 'Version {v} · Data: Recherche d’entreprises (data.gouv.fr), ADEME, Agence Bio, Annuaire Santé, Acceslibre, Koumoul, Données SITG, public registers and portals of several countries, © OpenStreetMap, Overture Maps, Foursquare',
  'Les suggestions ne répondent pas. Écrivez le lieu en entier, puis lancez la recherche.': 'Suggestions are not responding. Type the full place, then start the search.',
  // Réglages
  'Réglages': 'Settings',
  'Fermer': 'Close',
  'Bases consultées': 'Data sources',
  'Registre français des entreprises': 'French company register',
  'Toutes les sociétés de France, avec SIRET et salariés.': 'Every company in France, with SIRET and headcount.',
  'Commerces et services, dans le monde entier.': 'Shops and services worldwide.',
  'Commerces et services, avec le plus de contacts.': 'Shops and services, with the most contact details.',
  'Complète les commerces déjà trouvés : sites et e-mails, dans le monde entier.': 'Completes businesses already found: websites and emails, worldwide.',
  'Chercher dans les archives du web': 'Search the web archives',
  'Retrouve l’e-mail que montrait un site qui ne l’affiche plus, ou qui a disparu.': 'Finds the email a website used to show, if it no longer does or has gone.',
  'Annuaires officiels': 'Official directories',
  'E-mails d’artisans, professionnels de santé, producteurs bio, écoles et services publics, données touristiques des régions, registres publics d’autres pays, sites des mairies et offices de tourisme.': 'Emails of tradespeople, health professionals, organic producers, schools and public services, regional tourism data, public registers of other countries, town hall and tourist office websites.',
  'Recherche des contacts': 'Finding contacts',
  'Lire les sites des entreprises': 'Read company websites',
  'Trouve la plupart des e-mails, mais prend le plus de temps.': 'Finds most emails, but takes the most time.',
  'Chercher le site des entreprises qui n’en ont pas': 'Look for the website of businesses without one',
  'Gardé seulement si le téléphone, le SIREN ou l’adresse correspond.': 'Kept only if the phone number, SIREN or address matches.',
  'Au démarrage': 'On start',
  'Rayon proposé': 'Default radius',
  'Les changements s’appliquent aux prochaines recherches et actualisations.': 'Changes apply to future searches and refreshes.',
  'Sites déjà lus': 'Websites already read',
  'Tout relire': 'Read again',
  'Un site n’est pas relu avant 30 jours. Après ce bouton, actualisez une recherche pour relire ses sites.': 'A website is not read again for 30 days. After using this button, refresh a search to read its websites again.',
  '{n} site en mémoire': '{n} website remembered',
  '{n} sites en mémoire': '{n} websites remembered',
  'Mot de passe actuel': 'Current password',
  'Nouveau mot de passe': 'New password',
  'Les autres appareils seront déconnectés.': 'Other devices will be signed out.',
  'Changer le mot de passe': 'Change password',
  'Enregistré.': 'Saved.',
  'Les sites seront relus à la prochaine actualisation.': 'Websites will be read again at the next refresh.',
  'Mot de passe changé.': 'Password changed.',
  'Aucune base n’est activée pour ce lieu : voyez les réglages.': 'No data source is enabled for this place. Check the settings.',
  // Erreurs
  'Knockador ne répond pas. Vérifiez votre connexion.': 'Knockador is not responding. Check your connection.', 'Erreur {n}': 'Error {n}', 'Erreur interne. Consultez les journaux.': 'Internal error. Check the logs.',
  'Activité inconnue.': 'Unknown sector.', 'Adresse inconnue.': 'Unknown address.', 'Cette recherche n’existe plus.': 'This search no longer exists.', 'Page introuvable.': 'Page not found.', 'Demande refusée.': 'Request denied.',
  'Format refusé.': 'Format not accepted.', 'Demande trop longue.': 'Request too long.', 'Demande illisible.': 'The request could not be read.', 'Valeur hors limites.': 'Value out of range.',
  'La recherche de lieux ne répond pas ({e}).': 'Place search is not responding ({e}).', 'délai dépassé': 'timed out', 'connexion impossible': 'connection failed', 'zone trop grande ou serveur chargé': 'area too large or server busy',
  'La recherche de contacts a été interrompue par un redémarrage. Actualisez pour la terminer.': 'The contact search was interrupted by a restart. Refresh to finish it.',
  'Recherche interrompue par un redémarrage. Relancez-la.': 'The search was interrupted by a restart. Run it again.', 'La recherche a échoué : {e}. Relancez-la dans quelques minutes.': 'The search failed: {e}. Run it again in a few minutes.',
  '{n} sites plus éloignés n’ont pas été visités : réduisez le rayon pour les lire.': '{n} websites further away were not visited. Reduce the radius to read them.',
  'Le site de {n} entreprises plus éloignées n’a pas été cherché : réduisez le rayon pour l’avoir.': 'The websites of {n} businesses further away were not searched for. Reduce the radius to get them.',
  'Des annuaires se téléchargent encore : actualisez dans quelques minutes pour avoir plus d’e-mails.': 'Some directories are still downloading. Refresh in a few minutes to get more emails.',
  'La recherche a échoué : {e}.': 'The search failed: {e}.', 'Nouvel essai automatique dans {n} minutes.': 'It will try again by itself in {n} minutes.', 'Actualisez plus tard.': 'Refresh later.',
  'Des annuaires se téléchargent encore : ils donneront plus d’e-mails.': 'Some directories are still downloading: they will give more emails.', 'Sans réponse : {sources}. La liste est moins complète.': 'No response from: {sources}. The list is less complete.',
  'Sans réponse : {sources}. La liste est moins complète, actualisez plus tard.': 'No response from: {sources}. The list is less complete, refresh later.', 'registre français': 'French register',
  'Zone trop dense : la liste est incomplète. Réduisez le rayon ou choisissez une activité.': 'This area is too dense, so the list is incomplete. Reduce the radius or choose a sector.', 'Seules les {n} plus proches sont gardées.': 'Only the {n} closest are kept.',
  // Export
  'Nom': 'Name', 'Raison sociale': 'Legal name', 'Enseigne probable': 'Likely trade name', '{name} (à vérifier)': '{name} (to check)', 'Code NAF': 'NAF code', 'Code postal': 'Postcode', 'Ville': 'City', 'Distance (m)': 'Distance (m)',
  'Téléphone': 'Phone', 'E-mail': 'Email', 'Site': 'Website', 'Site disparu': 'Former website', 'Réseaux et annuaires': 'Social and directories', 'Création': 'Founded', 'SIRET': 'SIRET', 'Latitude': 'Latitude', 'Longitude': 'Longitude',
  'oui': 'yes', 'Sources': 'Sources', 'Registre': 'Register', 'OpenStreetMap': 'OpenStreetMap', 'Overture Maps': 'Overture Maps', 'Foursquare': 'Foursquare',
  'Aucun salarié': 'None', '1 ou 2': '1 or 2', '3 à 5': '3 to 5', '6 à 9': '6 to 9', '10 à 19': '10 to 19', '20 à 49': '20 to 49', '50 à 99': '50 to 99', '100 à 199': '100 to 199', '200 à 249': '200 to 249', '250 à 499': '250 to 499',
  '500 à 999': '500 to 999', '1 000 à 1 999': '1,000 to 1,999', '2 000 à 4 999': '2,000 to 4,999', '5 000 à 9 999': '5,000 to 9,999', '10 000 et plus': '10,000 or more',
  // Secteurs
  'Agriculture et pêche': 'Farming and fishing', 'Industries extractives': 'Mining and quarrying', 'Industrie et fabrication': 'Manufacturing', 'Énergie': 'Energy', 'Eau et déchets': 'Water and waste', 'Bâtiment': 'Construction', 'Commerce et garages': 'Shops and garages',
  'Transport et logistique': 'Transport and logistics', 'Hôtels et restaurants': 'Hotels and restaurants', 'Informatique et médias': 'IT and media', 'Banque et assurance': 'Banking and insurance', 'Immobilier': 'Real estate',
  'Conseil et professions libérales': 'Consulting and professions', 'Services aux entreprises': 'Business services', 'Administration': 'Public administration', 'Santé et social': 'Health and social care',
  'Loisirs et culture': 'Leisure and culture', 'Services aux particuliers': 'Personal services', 'Ménages employeurs': 'Household employers', 'Organisations internationales': 'International organisations',
};
// Activités, telles qu'elles sont enregistrées avec chaque entreprise.
const ACTIVITIES = `Restaurant=Restaurant|Restauration=Food service|Café=Café|Bar=Bar|Pub=Pub|Restauration rapide=Fast food|Glacier=Ice cream shop|Discothèque=Nightclub|Pharmacie=Pharmacy|Banque=Bank|Bureau de change=Currency exchange|Transfert d’argent=Money transfer
Clinique=Clinic|Médecin=Doctor|Dentiste=Dentist|Vétérinaire=Vet|Garde d’enfants=Childcare|Crèche ou maternelle=Nursery or kindergarten|Auto-école=Driving school|École de langues=Language school|École de musique=Music school|École de danse=Dance school
Location de voitures=Car rental|Lavage auto=Car wash|Contrôle technique=Vehicle inspection|Station-service=Petrol station|Cinéma=Cinema|Théâtre=Theatre|Casino=Casino|Espace de coworking=Coworking space|Studio=Studio|Salle d’événements=Event venue|Cybercafé=Internet café
Hôtel=Hotel|Motel=Motel|Auberge=Hostel|Chambres d’hôtes=Bed and breakfast|Location de vacances=Holiday rental|Camping=Campsite|Aire de camping-car=Caravan site|Galerie d’art=Art gallery|Musée=Museum|Parc de loisirs=Theme park|Salle de sport=Gym|Centre sportif=Sports centre
Bowling=Bowling alley|Escape game=Escape room|Salle de jeux=Arcade|Danse=Dance|Golf=Golf course|Port de plaisance=Marina|Sauna=Sauna|Supermarché=Supermarket|Épicerie=Convenience store|Boulangerie=Bakery|Boucherie=Butcher|Vêtements=Clothing|Chaussures=Shoes
Fleuriste=Florist|Bijouterie=Jeweller|Opticien=Optician|Librairie=Bookshop|Quincaillerie=Hardware store|Bricolage=DIY store|Meubles=Furniture|Électronique=Electronics|Informatique=IT|Téléphonie=Mobile phones|Concession automobile=Car dealer|Garage=Car repair
Pièces automobiles=Car parts|Motos=Motorcycles|Vélos=Bicycles|Pneus=Tyres|Vins et spiritueux=Wine and spirits|Caviste=Wine shop|Primeur=Greengrocer|Traiteur=Caterer or deli|Confiserie=Confectionery|Pâtisserie=Pastry shop|Chocolatier=Chocolate shop|Fromagerie=Cheese shop
Poissonnerie=Fishmonger|Cadeaux=Gifts|Jouets=Toys|Articles de sport=Sporting goods|Papeterie=Stationery|Presse=Newspapers|Tabac=Tobacconist|Cosmétiques=Cosmetics|Parfumerie=Perfume shop|Animalerie=Pet shop|Jardinerie=Garden centre|Décoration=Interior decoration
Coiffeur=Hairdresser|Institut de beauté=Beauty salon|Massage=Massage|Tatoueur=Tattoo studio|Laverie=Launderette|Pressing=Dry cleaner|Pompes funèbres=Funeral director|Toilettage=Pet grooming|Retouches=Alterations|Cordonnerie=Shoe repair|Agence de voyages=Travel agency
Location de matériel=Equipment rental|Reprographie=Copy shop|Photographe=Photographer|Grand magasin=Department store|Bazar=Variety store|Occasion=Second-hand|Antiquités=Antiques|Agence immobilière=Estate agent|Gestion immobilière=Property management|Assurance=Insurance
Services financiers=Financial services|Conseil financier=Financial adviser|Avocat=Lawyer|Notaire=Notary|Comptable=Accountant|Conseil fiscal=Tax adviser|Architecte=Architect|Ingénierie=Engineering|Géomètre=Surveyor|Agence de publicité=Advertising agency|Conseil=Consulting
Graphisme=Graphic design|Télécommunications=Telecommunications|Édition=Publishing|Agence d’emploi=Employment agency|Sécurité=Security|Déménagement=Removals|Logistique=Logistics|Coursier=Courier|Transport=Transport|Construction=Construction|Énergie=Energy|Enseignement=Education
Association=Association|Entreprise=Company|Électricien=Electrician|Plombier=Plumber|Menuisier=Joiner|Peintre en bâtiment=Painter and decorator|Couvreur=Roofer|Chauffage et climatisation=Heating and air conditioning|Plâtrier=Plasterer|Carreleur=Tiler|Vitrier=Glazier|Maçon=Builder
Tailleur de pierre=Stonemason|Isolation=Insulation|Pose de sols=Flooring|Fenêtres=Windows|Paysagiste=Landscape gardener|Nettoyage=Cleaning|Serrurier=Locksmith|Brasserie artisanale=Craft brewery|Domaine viticole=Winery|Tailleur=Tailor|Couturier=Dressmaker
Réparation électronique=Electronics repair|Commerce=Shop|Bureau=Office|Artisan=Craft business|Santé=Healthcare|Salon de thé ou bar à jus=Tea room or juice bar|Food truck=Food truck|Hébergement=Accommodation|Vêtements et mode=Clothing and fashion|Alimentation=Food shop
Maison, bricolage et jardin=Home, hardware and garden|Fleurs et cadeaux=Flowers and gifts|Livres, musique et vidéo=Books, music and video|Garage et services automobiles=Garage and car services|Beauté et parfumerie=Beauty and perfume|Loisirs créatifs=Arts and crafts supplies
Fournisseur ou distributeur=Supplier or distributor|Occasion et antiquités=Second-hand and antiques|Centre commercial=Shopping centre|Jouets et jeux=Toys and games|Instruments de musique=Musical instruments|Bazar et discount=Discount store|Fournitures de bureau=Office supplies
Marché de producteurs=Farmers’ market|Services professionnels=Professional services|Services juridiques=Legal services|Design et architecture=Design and architecture|Recherche=Research|Résidence=Residential building|Beauté et bien-être=Beauty and wellness
Association ou service social=Association or social service|Laverie ou pressing=Laundry or dry cleaner|Services pour animaux=Pet services|Services aux familles=Family services|Voyance=Psychic reading|Travaux et services à domicile=Home services|Services techniques et informatiques=Technical and IT services
Médias et communication=Media and communication|Événementiel=Events|Location=Rental|Environnement et nettoyage=Environment and cleaning|Fabrication=Manufacturing|Imprimerie=Printing|Brasserie, distillerie=Brewery or distillery|Agriculture=Farming|Transport et livraison=Transport and delivery
Stockage=Storage|Psychologie et santé mentale=Psychology and mental health|Analyses et imagerie=Medical tests and imaging|Médecine douce=Alternative medicine|Kinésithérapie et rééducation=Physiotherapy and rehabilitation|Cabinet médical=Medical practice
Ophtalmologie et optique=Eye care|Résidence pour seniors=Senior living|École spécialisée=Specialist school|Cours particuliers=Tutoring|École=School|Sport et remise en forme=Sport and fitness|Club de sport ou de loisirs=Sports or leisure club|Salle de concert=Music venue
Arts et spectacles=Arts and entertainment|Loisirs=Leisure`;
const ACTIVITY = Object.fromEntries(ACTIVITIES.split(/[|\n]/).map((p) => p.split('=')));

/** Texte dans la langue voulue. Les nombres sont écrits selon la langue, les textes connus traduits. */
export function tr(lang, key, values = {}) {
  if (!key) return '';
  const text = lang === 'fr' ? key : EN[key] ?? key;
  return text.replace(/\{(\w+)\}/g, (all, k) => {
    const show = (v) => (typeof v === 'number' ? v.toLocaleString(lang === 'fr' ? 'fr-FR' : 'en-GB') : typeof v === 'string' && Object.hasOwn(EN, v) ? tr(lang, v) : String(v));
    return Object.hasOwn(values, k) ? (Array.isArray(values[k]) ? values[k].map(show).join(', ') : show(values[k])) : all;
  });
}

export const activity = (lang, label) => (lang === 'fr' ? label : ACTIVITY[label] ?? EN[label] ?? label);

/** Messages d'une recherche : liste de [clé, valeurs]. Ceux de la version 1.1 étaient du texte simple. */
export function notes(lang, message) {
  if (!Array.isArray(message)) return message ? tr(lang, message) : '';
  return message.map(([key, values]) => tr(lang, key, values)).join(' ');
}

/** Première langue connue de la liste ; anglais à défaut. */
export const pick = (languages) => (languages.map((l) => String(l).slice(0, 2).toLowerCase()).find((l) => l === 'fr' || l === 'en') ?? 'en');
export const known = (key) => Object.hasOwn(EN, key) || Object.hasOwn(ACTIVITY, key);
