// Catégories d'Overture Maps -> [section, libellé]. Ce qui manque ici est gardé sans section.
const TABLE = `
I|Restaurant|restaurant
I|Restauration|casual_eatery food_service food_and_drink food_court
I|Bar|bar lounge alcoholic_beverage_venue
I|Café|cafe coffee_shop
I|Restauration rapide|fast_food_restaurant
I|Salon de thé ou bar à jus|non_alcoholic_beverage_venue smoothie_juice_bar
I|Food truck|food_truck_stand
I|Hôtel|hotel resort inn
I|Hébergement|lodging
I|Location de vacances|private_lodging
I|Chambres d’hôtes|bed_and_breakfast
I|Camping|campground
G|Vêtements et mode|fashion_and_apparel_store
G|Alimentation|food_and_beverage_store
G|Maison, bricolage et jardin|hardware_home_and_garden_store
G|Commerce|shopping specialty_store kiosk market
G|Fleurs et cadeaux|flowers_and_gifts_store
G|Livres, musique et vidéo|books_music_and_video_store
G|Électronique|electronics_store
G|Pharmacie|pharmacy_and_drug_store
G|Garage et services automobiles|automotive_service vehicle_service
G|Épicerie|convenience_store
G|Beauté et parfumerie|personal_care_and_beauty_store
G|Loisirs créatifs|arts_crafts_and_hobby_store
G|Articles de sport|sporting_goods_store
G|Fournisseur ou distributeur|supplier_or_distributor wholesaler
G|Occasion et antiquités|second_hand_store
G|Centre commercial|shopping_mall
G|Concession automobile|vehicle_dealer auto_dealer
G|Pièces automobiles|vehicle_parts_store
G|Jouets et jeux|toys_and_games_store
G|Grand magasin|department_store superstore warehouse_club_store
G|Instruments de musique|musical_instrument_and_pro_audio_store
G|Station-service|gas_station fueling_station
G|Bazar et discount|discount_store
G|Fournitures de bureau|office_supply_store
G|Animalerie|animal_and_pet_store
G|Marché de producteurs|farmers_market
M|Services professionnels|professional_service services_and_business
M|Avocat|attorney_or_law_firm
M|Services juridiques|legal_service
M|Design et architecture|design_service
M|Recherche|research_institute b2b_science_and_technology_service
N|Services aux entreprises|b2b_service b2b_office_and_professional_service
|Entreprise|corporate_or_business_office
K|Services financiers|financial_service
K|Banque|bank_or_credit_union
L|Immobilier|real_estate_service housing_or_property_service
L|Résidence|condominium apartment
S|Beauté et bien-être|personal_or_beauty_service wellness_service
S|Association ou service social|social_or_community_service civic_organization social_club youth_organization labor_union
S|Laverie ou pressing|laundry_service
S|Services pour animaux|animal_or_pet_service
S|Services aux familles|family_service
S|Voyance|psychic_advising astrological_advising spiritual_advising
F|Travaux et services à domicile|home_service
F|Bâtiment|building_or_construction_service
J|Services techniques et informatiques|technical_service
J|Médias et communication|media_service radio_station television_station
J|Télécommunications|telecommunications_service
N|Agence de voyages|travel_service travel_and_transportation
N|Événementiel|event_or_party_service event_venue
N|Location|rental_service recreational_equipment_rental
N|Sécurité|security_service
N|Environnement et nettoyage|environmental_or_ecological_service
C|Fabrication|manufacturer industrial_facility_or_service b2b_industrial_and_machine_service
C|Imprimerie|printing_service
C|Brasserie, distillerie|brewery distillery
A|Domaine viticole|winery
A|Agriculture|farm agricultural_service
D|Énergie|b2b_energy_and_utility_service electric_utility_provider natural_gas_utility_provider
H|Transport et livraison|shipping_or_delivery_service b2b_transportation_and_storage_service taxi_or_ride_share_service air_transport_facility_or_service ferry_service
H|Stockage|storage_facility
Q|Psychologie et santé mentale|behavioral_or_mental_health_clinic
Q|Analyses et imagerie|diagnostics_imaging_or_lab_service
Q|Médecine douce|complementary_and_alternative_medicine
Q|Dentiste|dental_clinic
Q|Santé|specialized_health_care health_care medical_service specialized_medical_facility outpatient_care_facility
Q|Kinésithérapie et rééducation|physical_medicine_and_rehabilitation
Q|Cabinet médical|primary_care_or_general_clinic pediatric_clinic reproductive_perinatal_and_womens_care surgery walk_in_clinic urgent_care_clinic
Q|Ophtalmologie et optique|vision_or_eye_care_clinic
Q|Résidence pour seniors|senior_living_facility
P|Enseignement|college_university education place_of_learning educational_service educational_facility
P|École spécialisée|specialty_school
P|Cours particuliers|tutoring_service
P|École|elementary_school high_school middle_school preschool
R|Galerie d’art|art_gallery
R|Sport et remise en forme|sport_or_fitness_facility gym fitness_studio
R|Club de sport ou de loisirs|sport_or_recreation_club sport_league sport_team sports_and_recreation
R|Salle de concert|music_venue
R|Arts et spectacles|arts_and_entertainment arts_and_crafts_space performing_arts_venue festival_venue comedy_club
R|Discothèque|dance_club nightlife_venue adult_entertainment_venue
R|Musée|museum
R|Cinéma|movie_theater
R|Théâtre|theatre_venue
R|Loisirs|amusement_park amusement_attraction gaming_venue arcade skating_rink casino zoo aquarium science_attraction
R|Port de plaisance|marina`;

export const CATEGORIES = new Map();
for (const line of TABLE.trim().split('\n')) {
  const [section, activity, names] = line.split('|');
  for (const n of names.split(' ')) CATEGORIES.set(n, { section, activity });
}

/** Lieux qui ne sont pas des entreprises à contacter. */
export const NOT_BUSINESS = /historic|worship|religious|government|parking|public_|transit|station$|^atm$|embassy|^park$|monument|library|plaza|campus|hospital|emergency|lake|beach|court|community_|cultural_center|swimming_pool|political|sculpture|bridge|mountain|police|airport|civic_center|stadium|trail|geographic|river|military|rail_|garden|national_park|field$|lighthouse|street_art|island|castle|fort$|cemetery|pier|built_feature|fairgrounds|restroom|dog_park|skate_park|food_bank|canal|water_utility|ev_charging/;
