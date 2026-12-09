/** Minimal synthetic documents for each supported syntax. Not real invoices. */

export const UBL_XRECHNUNG = `<?xml version="1.0" encoding="UTF-8"?>
<!-- SYNTHETIC -->
<Invoice xmlns="urn:oasis:names:specification:ubl:schema:xsd:Invoice-2"
         xmlns:cac="urn:oasis:names:specification:ubl:schema:xsd:CommonAggregateComponents-2"
         xmlns:cbc="urn:oasis:names:specification:ubl:schema:xsd:CommonBasicComponents-2">
  <cbc:CustomizationID>urn:cen.eu:en16931:2017#compliant#urn:xeinkauf.de:kosit:xrechnung_3.0</cbc:CustomizationID>
  <cbc:ID>RE-1</cbc:ID>
</Invoice>`;

export const UBL_PEPPOL = `<?xml version="1.0"?>
<ubl:Invoice xmlns:ubl="urn:oasis:names:specification:ubl:schema:xsd:Invoice-2" xmlns:cbc="urn:oasis:names:specification:ubl:schema:xsd:CommonBasicComponents-2">
  <cbc:CustomizationID>urn:cen.eu:en16931:2017#compliant#urn:fdc:peppol.eu:2017:poacc:billing:3.0</cbc:CustomizationID>
</ubl:Invoice>`;

export const UBL_CREDIT_NOTE_NO_BT24 = `<CreditNote xmlns="urn:oasis:names:specification:ubl:schema:xsd:CreditNote-2"><ID>CN-1</ID></CreditNote>`;

const cii = (guideline: string, country = "FR") => `<?xml version="1.0" encoding="UTF-8"?>
<rsm:CrossIndustryInvoice xmlns:rsm="urn:un:unece:uncefact:data:standard:CrossIndustryInvoice:100"
    xmlns:ram="urn:un:unece:uncefact:data:standard:ReusableAggregateBusinessInformationEntity:100">
  <rsm:ExchangedDocumentContext>
    <ram:BusinessProcessSpecifiedDocumentContextParameter><ram:ID>A1</ram:ID></ram:BusinessProcessSpecifiedDocumentContextParameter>
    <ram:GuidelineSpecifiedDocumentContextParameter>
      <ram:ID>${guideline}</ram:ID>
    </ram:GuidelineSpecifiedDocumentContextParameter>
  </rsm:ExchangedDocumentContext>
  <rsm:SupplyChainTradeTransaction><ram:ApplicableHeaderTradeAgreement>
    <ram:SellerTradeParty><ram:Name>S</ram:Name><ram:PostalTradeAddress><ram:CountryID>${country}</ram:CountryID></ram:PostalTradeAddress></ram:SellerTradeParty>
  </ram:ApplicableHeaderTradeAgreement></rsm:SupplyChainTradeTransaction>
</rsm:CrossIndustryInvoice>`;

export const CII_FACTURX_BASIC = cii("urn:cen.eu:en16931:2017#compliant#urn:factur-x.eu:1p0:basic");
export const CII_FACTURX_MINIMUM = cii("urn:factur-x.eu:1p0:minimum");
export const CII_ZUGFERD_20 = cii("urn:cen.eu:en16931:2017#conformant#urn:zugferd.de:2p0:extended", "DE");
export const CII_XRECHNUNG = cii("urn:cen.eu:en16931:2017#compliant#urn:xeinkauf.de:kosit:xrechnung_3.0", "DE");
export const CII_EN16931_IT = cii("urn:cen.eu:en16931:2017", "IT");
export const CII_EN16931_FR = cii("urn:cen.eu:en16931:2017", "FR");
export const CII_EN16931_DE = cii("urn:cen.eu:en16931:2017", "DE");

export const ZUGFERD_1 = `<rsm:CrossIndustryDocument xmlns:rsm="urn:ferd:CrossIndustryDocument:invoice:1p0"></rsm:CrossIndustryDocument>`;

export const KSEF_FA2 = `﻿<?xml version="1.0" encoding="UTF-8"?>
<Faktura xmlns="http://crd.gov.pl/wzor/2023/06/29/12648/">
  <Naglowek>
    <KodFormularza kodSystemowy="FA (2)" wersjaSchemy="1-0E">FA</KodFormularza>
    <WariantFormularza>2</WariantFormularza>
  </Naglowek>
</Faktura>`;

export const KSEF_FA3 = `<Faktura xmlns="http://crd.gov.pl/wzor/2025/06/25/13775/"><Naglowek><KodFormularza kodSystemowy="FA (3)" wersjaSchemy="1-0E">FA</KodFormularza><WariantFormularza>3</WariantFormularza></Naglowek></Faktura>`;

export const FACTURAE_322 = `<?xml version="1.0" encoding="UTF-8"?>
<fe:Facturae xmlns:ds="http://www.w3.org/2000/09/xmldsig#" xmlns:fe="http://www.facturae.gob.es/formato/Versiones/Facturaev3_2_2.xml">
  <FileHeader><SchemaVersion>3.2.2</SchemaVersion><Modality>I</Modality></FileHeader>
</fe:Facturae>`;

export const VERIFACTU_ALTA = `<?xml version="1.0" encoding="UTF-8"?>
<sum1:RegistroAlta xmlns:sum1="https://www2.agenciatributaria.gob.es/static_files/common/internet/dep/aplicaciones/es/aeat/tike/cont/ws/SuministroInformacion.xsd">
  <sum1:IDVersion>1.0</sum1:IDVersion>
  <sum1:IDFactura><sum1:IDEmisorFactura>B12345674</sum1:IDEmisorFactura></sum1:IDFactura>
</sum1:RegistroAlta>`;

export const VERIFACTU_PLAIN = `<RegistroFacturacionAlta><IDFactura><IDEmisorFactura>B87654323</IDEmisorFactura></IDFactura></RegistroFacturacionAlta>`;

export const UNKNOWN_ROOT = `<?xml version="1.0"?><Order xmlns="urn:oasis:names:specification:ubl:schema:xsd:Order-2"/>`;
export const WRONG_UBL_NS = `<Invoice xmlns="urn:oasis:names:specification:ubl:schema:xsd:Invoice-3"/>`;
export const MALFORMED = `<?xml version="1.0"?> just text`;
