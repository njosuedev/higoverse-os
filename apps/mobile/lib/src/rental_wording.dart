// The standard rental agreement wording, as on the website
// (apps/web/lib/rental-print.ts DEFAULT_AGREEMENT): used for a language the
// company hasn't written its own for.

const defaultAgreement = <String, Map<String, Object>>{
  'rw': {
    'title': 'AMASEZERANO YO GUKODESHA IMODOKA',
    'intro': 'Uyu munsi, ku wa {agreement_date}, hagati ya {company}, ifite TIN {company_tin}, ikorera ubucuruzi bwo kugurisha no gukodesha imodoka i {company_address}, na {customer} ukodesheje imodoka, ufite indangamuntu nimero {customer_id}, telefoni {customer_phone}, utuye {customer_address}, hakozwe amasezerano akurikira:',
    'articles': [
      {'title': 'Ingingo ya 1: Icyo amasezerano agamije', 'body': 'Aya masezerano agamije gukodesha imodoka y’ikigo kuri {customer} mu gihe cya {days}, hakurikijwe ibikubiye muri aya masezerano.'},
      {'title': 'Ingingo ya 2: Amakuru aranga imodoka', 'body': 'Imodoka ikodeshejwe irangwa n’amakuru akurikira:\n- Ubwoko bw’imodoka: {car}\n- Nimero ya pulake: {plate}\n- Nimero ya chassis: {chassis}'},
      {'title': 'Ingingo ya 3: Igihe amasezerano azamara', 'body': 'Aya masezerano atangiye ku wa {start_date}, azarangira ku wa {end_date}.\nKongera igihe cy’ubukode bizakorwa gusa ari uko impande zombi zibyumvikanyeho.'},
      {'title': 'Ingingo ya 4: Inshingano z’ukodesha', 'body': 'Ukodesha yemeye:\n1. Gukoresha imodoka mu buryo bwemewe n’amategeko no kuyitaho neza.\n2. Kutayikoresha mu bikorwa binyuranyije n’amategeko.\n3. Kumenyesha uwamukodesheje igihe habaye impanuka, cyangwa ikindi kibazo cyose gikomeye kijyanye n’imodoka. Ukodesheje imodoka arebwa no gukoresha imodoka mu gihe imupfiriye mu biganza, akazirikana ko azasubiza imodoka nk’uko yayihawe.\n4. Gusubiza imodoka ku munsi amasezerano azarangiriraho, imeze neza nk’uko yayishyikirijwe.'},
      {'title': 'Ingingo ya 5: Ubukode n’uburyo bwo kwishyura', 'body': '{customer} yishyuye amafaranga y’ubukode angana na {rent}, hamwe na {deposit} ya kosiyo.\nKosiyo izasubizwa {customer} igihe azaba asubije imodoka imeze neza, nta byangiritse byatewe n’ikoreshwa ryayo. Mu gihe hagaragaye ibyangiritse byatewe n’uwakodesheje, amafaranga akenewe mu gusana imodoka azavanwa kuri kosiyo, naho amafaranga asigaye asubizwe {customer}.'},
      {'title': 'Ingingo ya 6: Kwemeza amasezerano', 'body': 'Impande zombi zemeje ko zasomye, zumvise kandi zemeye ibikubiye muri aya masezerano, zikaba ziyashyizeho umukono ku bushake bwazo.'},
    ],
    'closing': 'Bikorewe i Kigali, ku wa {agreement_date}.',
  },
  'en': {
    'title': 'CAR RENTAL AGREEMENT',
    'intro': 'Today, on {agreement_date}, between {company}, having TIN {company_tin}, engaged in the business of selling and renting cars in {company_address}, and {customer}, having rented the car, holding national ID number {customer_id}, telephone {customer_phone}, residing at {customer_address}, the following agreement has been made:',
    'articles': [
      {'title': 'Article 1: Purpose of the agreement', 'body': 'This agreement is for the rental of a {company} car to {customer} for a period of {days}, in accordance with the contents of this agreement.'},
      {'title': 'Article 2: Vehicle details', 'body': 'The rented car is identified by the following details:\n- Type of car: {car}\n- Plate number: {plate}\n- Chassis number: {chassis}'},
      {'title': 'Article 3: Duration of the agreement', 'body': 'This agreement starts on {start_date}, and will end on {end_date}.\nExtension of the rental period will only be done if both parties agree.'},
      {'title': 'Article 4: Obligations of the Borrower', 'body': 'The Borrower agrees to:\n1. Use the car lawfully and take good care of it.\n2. Not use it for any unlawful activities.\n3. Notify the Lender in the event of an accident, or any other serious problem relating to the car caused by the Borrower. The Borrower is responsible for using the car while it is in their hands, bearing in mind that they will return the car as it was given to them.\n4. Return the car on the day the agreement ends, in the same good condition as when it was handed over.'},
      {'title': 'Article 5: Rent and method of payment', 'body': '{customer} has paid rental fees amounting to {rent}, together with {deposit} as a deposit.\nThe deposit will be refunded to {customer} when he/she returns the car in good condition, with no damage caused by its use. Where damage caused by the Borrower is found, the amount needed to repair the car will be deducted from the deposit, and the remaining amount will be refunded to {customer}.'},
      {'title': 'Article 6: Confirmation of the agreement', 'body': 'Both parties confirm that they have read, understood and accepted the contents of this agreement, and have signed it voluntarily.'},
    ],
    'closing': 'Done at Kigali, on {agreement_date}.',
  },
  'fr': {
    'title': 'CONTRAT DE LOCATION DE VÉHICULE',
    'intro': 'Ce jour, {agreement_date}, entre {company}, TIN {company_tin}, société de vente et de location de véhicules située à {company_address}, et {customer}, le locataire, titulaire de la carte d’identité n° {customer_id}, téléphone {customer_phone}, domicilié(e) à {customer_address}, il a été convenu ce qui suit :',
    'articles': [
      {'title': 'Article 1 : Objet du contrat', 'body': 'Le présent contrat a pour objet la location du véhicule de la société à {customer} pour une durée de {days}, selon les conditions ci-dessous.'},
      {'title': 'Article 2 : Identification du véhicule', 'body': 'Le véhicule loué est identifié comme suit :\n- Type de véhicule : {car}\n- Numéro de plaque : {plate}\n- Numéro de châssis : {chassis}'},
      {'title': 'Article 3 : Durée du contrat', 'body': 'Le présent contrat commence le {start_date} et prend fin le {end_date}.\nLa durée de location ne peut être prolongée qu’avec l’accord des deux parties.'},
      {'title': 'Article 4 : Obligations du locataire', 'body': 'Le locataire s’engage à :\n1. Utiliser le véhicule conformément à la loi et en prendre soin.\n2. Ne pas l’utiliser pour des activités illégales.\n3. Informer la société de tout accident ou autre problème grave concernant le véhicule. Le locataire est responsable du véhicule tant qu’il est en sa possession et doit le rendre dans l’état où il l’a reçu.\n4. Rendre le véhicule à la date de fin du contrat, en bon état, tel qu’il lui a été remis.'},
      {'title': 'Article 5 : Loyer et paiement', 'body': '{customer} a payé un loyer de {rent}, ainsi qu’une caution de {deposit}.\nLa caution sera rendue à {customer} lorsque le véhicule sera restitué en bon état, sans dommage dû à son utilisation. En cas de dommages causés par le locataire, les frais de réparation seront retenus sur la caution et le solde rendu à {customer}.'},
      {'title': 'Article 6 : Signatures', 'body': 'Les deux parties déclarent avoir lu, compris et accepté le présent contrat, et le signent de leur plein gré.'},
    ],
    'closing': 'Fait à Kigali, le {agreement_date}.',
  },
};
