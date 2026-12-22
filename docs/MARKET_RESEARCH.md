# Tender Management App: Market Research (India-first, all domains)

*Prepared 22 Dec 2026. Facts carry a source number like [S1]. Anything marked **(inferred)** is our own design judgement, not a sourced fact. Vendor claims are reported as vendor claims.*

---

## 1. Indian government e-procurement landscape

### 1.1 CPPP, GePNIC and state portals
- **GePNIC** is NIC's e-procurement product. It covers the whole cycle: "tender indenting through tender preparation, bidding, bid evaluation, and contract award", with bid encryption/decryption and digital signatures [S3]. NIC sources say it is used in about **31 States/UTs and 700+ central entities** [S2]. It is described as a single configurable product, and it is the engine behind CPPP [S2].
- **State portals are separate GePNIC instances** on their own domains: mahatenders.gov.in, tntenders.gov.in, etender.up.nic.in, wbtenders.gov.in, eproc.rajasthan.gov.in, mptenders.gov.in, tendersodisha.gov.in, etenders.kerala.gov.in and others [S5]. UP's own site names etender.up.nic.in, run by UPLC as nodal agency [S6].
- **Not every state uses GePNIC.** Karnataka runs its own **KPPP** under the KTPP Act 1999. Third-party sources describe it as bilingual (English/Kannada) [S7].
- CPPP also republishes state and GeM tenders. Its public pages include "States – Tenders Closing in 14 days" and a GeM-tender listing [S5][S8].
- **Organisation hierarchy:** a CPPP notice stores the buyer as an "Organisation Chain" with `||`-separated levels, e.g. `Department of Health Research||Indian Council of Medical Research` [S1]. **(inferred)** Model the buyer as a tree (State → Department → Organisation → Division/Unit) and do not store it as a flat string.

### 1.2 GeM
- GeM offers direct purchase, comparison (L1), e-bidding and reverse auction [S9].
- GFR Rule 149 (amended 10.07.2024) sets the GeM thresholds [S4]:
  - up to ₹50,000: any GeM supplier;
  - ₹50,000 to ₹10 lakh: the lowest price among sellers of at least three manufacturers;
  - above ₹10 lakh: online bidding or reverse auction is mandatory.
- Scale: in FY 2025-26 GMV passed ₹5 lakh crore, and cumulative GMV reached ₹18.4 lakh crore. MSEs executed 68% of orders, worth 47.1% of GMV. These figures come from secondary reports of PIB data [S9].

### 1.3 Procurement rules the app should encode
All rule texts below are from GFR 2017 as amended to 31-07-2024 [S4], except where another source is cited.

| Rule | Fact | App implication **(inferred)** |
|---|---|---|
| GFR 159/160 | Central bodies must publish tenders, corrigenda and award details on CPPP, and must receive all bids through e-procurement portals | Tender notices, corrigenda and Award of Contract (AOC) are three separate objects, each with its own publish step |
| GFR 161 | Advertised Tender Enquiry is used for **≥ ₹50 lakh** and is advertised on GeM and GeM-CPPP. Minimum bid time is **3 weeks** (4 weeks when bids from abroad are sought). No fee may be charged for downloaded tender documents | Validate dates against these minimums, and default the tender fee to 0 |
| GFR 162 | Limited Tender Enquiry is for up to ₹50 lakh and needs more than 3 supplier firms | Tender-type rules |
| GFR 163 / 187 | **Two-bid system**: technical and financial bids in separate covers; financial bids opened only for technically qualified bidders | Cover configuration, plus staged opening |
| GFR 167 | **Electronic reverse auction**: online, real-time bidding with successively better bids | A reverse-auction module (P2) |
| GFR 170 | **EMD (bid security) is 2–5%** of estimated value. MSEs, firms registered with the Central Purchase Organisation or the Ministry/Department, and DPIIT-recognised startups are exempt. A "Bid Securing Declaration" may replace EMD. EMD stays valid 45 days beyond bid validity, and unsuccessful bidders get it back within 30 days of award | Exemption rule engine, EMD calculator, refund tracker |
| GFR 171 | **Performance security is 3–5%** for goods and services (amended 01.01.2024); for works it stays 3–10% | Post-award obligation tracking |
| GFR 173 | Award to the **lowest evaluated responsive bidder**. Price negotiation only with L1, and only in exceptional cases. Extending bid validity is discouraged. Pre-bid conference date must be stated | L1 evaluation, bid-validity countdown |
| GFR 192 | **QCBS** for consultancy: quality weight capped at **80%** (e.g. 70:30), with a minimum technical score. LCS (lowest cost) is used for routine work | A configurable QCBS scoring engine |
| PPP-MII Order | Class-I local supplier has **≥ 50% local content**; Class-II has >20% and <50% [S10]. Secondary sources give a **20% margin of purchase preference**, and a 50/50 quantity split when L1 is not Class-I [S11] (verify against the current order) | Local-content declaration field, plus a preference calculator |
| MSE Policy 2012 | **25% annual procurement target** from MSEs, with 4% from SC/ST-owned and 3% from women-owned MSEs. An MSE within **L1+15%** may supply at least 25% of the tendered value if it matches L1 [S12] | MSE purchase-preference workflow, and target dashboards |
| DSC | Bidder enrolment requires mapping a **Class III DSC** (signing; some portals also require encryption) [S13] | A DSC metadata field. **(inferred)** Real signing is out of scope for a proof of concept; simulate it with a mock signature |

---

## 2. Standard tender notice fields
These are the labels exactly as printed on a CPPP/GePNIC "Tender Details" page [S1]. Values in quotes are examples.

- **Basic Details:** Organisation Chain · Tender Reference Number · Tender ID (`2022_DoHR_668326_2`) · Tender Type ("Open Tender"; Limited/EOI etc. **(inferred)**) · Form of Contract ("Works"; Item Rate/Lump-sum/Supply etc. **(inferred)**) · Tender Category ("Services"; Goods/Works) · No. of Covers · Payment Mode · Is Multi Currency Allowed For BOQ / For Fee
- **Cover Details:** Cover No · Cover (e.g. "Fee/PreQual/Technical/Finance") · Document Type (.pdf/.xls) · Description
- **Tender Fee Details:** Tender Fee in ₹ · Fee Payable To · Fee Payable At · Tender Fee Exemption Allowed
- **EMD Fee Details:** EMD Amount in ₹ · EMD Exemption Allowed · EMD Fee Type (fixed or percentage) · EMD Percentage · EMD Payable To · EMD Payable At
- **Work/Item(s):**
  - Title · Work Description · Pre Qualification Details
  - Tender Value in ₹ · Product Category ("Facility Management Services") · Sub category · Contract Type
  - Bid Validity (Days) · Period Of Work (Days)
  - Location · Pincode
  - Pre Bid Meeting Place · Pre Bid Meeting Address · Pre Bid Meeting Date · Bid Opening Place
- **Critical Dates:**
  - Publish Date · Bid Opening Date
  - Document Download/Sale Start Date · Document Download/Sale End Date
  - Clarification Start Date · Clarification End Date
  - Bid Submission Start Date · Bid Submission End Date
- **Tender Documents:** NIT documents and Work Item documents (name, type, description, size)
- **Tender Inviting Authority:** Name · Address
- **Tender Creator Details:** Created By · Designation · Created Date

**(inferred) Fields to add on top of the CPPP set:** state/district, MSE-preference applicable, MII local-content class required, startup relaxation, performance security %, evaluation method (L1 / QCBS weight / LCS), reverse auction flag, two-stage bidding flag, a corrigendum list (diffed versions), AOC (winner, contract value, date), and the GeM bid number where the tender is a GeM bid.

---

## 3. Indian commercial tender-intelligence aggregators

- **BidAssist** [S14]
  - Coverage: 36 states/UTs, 14,000+ authorities, 2,000+ portals; claims 4.5 lakh+ active tenders.
  - Search: AI natural-language search that sets category, state, value and date filters for you. AI keyword suggestions claim "+65% more tenders".
  - Alerts: daily WhatsApp/email alerts at 7 am covering new matches, corrigenda and results. Shows old-vs-new EMD and date changes.
  - Results data: every bidder's quoted price, L1 against the department estimate, and a BoQ comparison chart.
  - Services: GeM and bid-advisory services.
  - Pricing: free tier; paid plans from **₹208/month**; 3-day trial.
- **TenderTiger** [S15]
  - Search: Hindi/English natural-language search over tenders, BOQ line items, corrigenda and past awards; filters by CPV code, turnover and state.
  - Alerts: WhatsApp/email alerts, claimed within 15 minutes of release.
  - Competitor intelligence: "Competitor AOC & Disqualification Radar"; BOQ item-rate benchmarks.
  - AI: an AI agent that checks PQ criteria and drafts bids; PQ compliance extraction; annexure auto-fill; multi-document Q&A.
  - Integrations: **an MCP server**, REST API with webhooks, and a WhatsApp assistant.
  - Teams: role-based routing.
  - Pricing: credit-based; no tier prices published.
- **Tender247** (third-party listings only; its site blocked fetches) [S16]
  - Alerts and export: email/WhatsApp tender and corrigendum alerts; Excel export.
  - AI: AI-curated recommendations and eligibility summaries.
  - Competitor data: **Bidspy 247** with competitor bid history, BOQs and probable participants.
  - Workflow: approval routing, reminders, escalations.
  - Pricing: not public.
- **TendersOnTime** [S17]
  - Coverage: global, 240+ economies; tenders, RFPs, EOIs, reverse auctions, contract awards, procurement plans and PPP/EPC projects.
  - Data customers: supplies award data to UN-ITC.
  - Pricing: tiers Global Basic, Premium, Platinum and Enterprise. Enterprise adds API, analytics and WhatsApp alerts. Prices not public.
- **TendersInfo** [S18]
  - Coverage: claims 500k+ live tenders across 100+ countries and 153+ industries.
  - Browsing: by sector, region, product, country and Indian state.
  - Other data: contract awards, projects, procurement news, and tenders from funding agencies (World Bank, ADB).
  - Pricing: free trial; prices not public.

**Pattern:** India-focused aggregators all compete on the same things: coverage, WhatsApp alerts, corrigendum tracking and L1/award history. The newer differentiators are AI search, AI summaries and competitor analytics.

---

## 4. Global procurement platforms and AI tender tools

**Portals**
- **TED (EU):** search by CPV; signed-in users get up to **25 saved searches** plus RSS feeds; a search API and bulk XML; eForms notices [S19].
- **SAM.gov:** saved searches with email notifications; "Follow" on individual records; notice types include Presolicitation, Sources Sought, Solicitation and Award; a public Opportunities API [S20].

**Intelligence tools**
- **Deltek GovWin IQ** (Dela AI) [S21]:
  - Smart Search turns typed phrases into filters;
  - Smart Summaries of opportunities, agencies and awards;
  - "Ask Dela" Q&A over procurement documents;
  - **Smart Fit Scores** weighted by NAICS, agency history, incumbency and other factors;
  - analyst-tracked opportunities from forecast to award.

**Enterprise source-to-pay suites**
- **SAP Ariba:** a Joule **Bid Analysis Agent** that compares bids on total cost and produces an executive summary, compliance and strategic-fit analysis, and a recommended award scenario. It also summarises supplier responses [S22].
- **Coupa Navi:** agents create RFP events from contracts or requisitions using templates, turn plain language into cost/scoring formulas, and support supplier discovery [S23].
- **JAGGAER JAI:** AI agents for RFx creation, bid analysis, negotiation support and award recommendations; vendor-stated metrics [S24].

**AI bid tools (bidder side)**
- **Tendium** (Louie AI) [S25]: AI executive summary of the tender; a "Smart Checklist" for bid/no-bid; "Ask Louie" Q&A over tender documents; page-review tracking; Bid Studio.
- **Stotles** [S26]: pre-tender signals from budgets and board papers; expiring-contract filters; bid/no-bid and first drafts from a "win library"; buyer Q&A "cited to the source"; integrations with Salesforce, HubSpot, Dynamics and Zoho CRM.
- **Altura** [S27]: analyses every document in a tender pack; requirement extraction with "compliance status with reasoning for every line" (a compliance matrix); go/no-go criteria traced to the source document; drafts answers from a "Knowledge Library"; clarification-question generation; Bid Book workflow.
- **Brainial** [S28]: identifies requirements, risks and red flags "with source references"; bid/no-bid support; suggests clarification answers; a co-writer that drafts in the company's tone, building on past tenders.

**Common AI feature set across vendors:**
1. Summary
2. Requirement/eligibility extraction with citations, leading to a compliance matrix
3. Go/no-go or fit score
4. Q&A grounded in the documents
5. Drafting from a library of past winning answers
6. Bid comparison for buyers

---

## 5. Feature comparison table

✓ = found in sources · – = not found in sources (not proof that the feature is absent)

| Platform | Faceted search | Saved search / alerts | Corrigendum tracking | Award / competitor analytics | Bid workflow / team | AI summary / extraction | Doc Q&A (RAG) | Fit / go-no-go score | API / MCP | Public price |
|---|---|---|---|---|---|---|---|---|---|---|
| CPPP / GePNIC | Listings by state / closing date | – | ✓ (corrigenda published) | AOC published | Buyer-side roles | – | – | – | – | Free |
| BidAssist | ✓ + NL search | ✓ WhatsApp/email | ✓ old vs new | ✓ all bidder prices, L1 vs estimate | – | ✓ | – | – | – | From ₹208/mo |
| TenderTiger | ✓ CPV + NL | ✓ | ✓ | ✓ AOC/disqualification | ✓ routing | ✓ PQ extraction | ✓ multi-doc | ✓ PQ check | ✓ API + **MCP** | Credits |
| Tender247 | AI recommendations | ✓ | ✓ | ✓ Bidspy | ✓ approvals | ✓ eligibility summary | – | – | – | Not public |
| TendersOnTime | – | ✓ (WhatsApp in Enterprise) | – | ✓ awards | – | – | – | – | ✓ (Enterprise) | Not public |
| TED (EU) | ✓ CPV | ✓ 25 + RSS | – | Award notices | – | – | – | – | ✓ API | Free |
| SAM.gov | ✓ | ✓ + Follow | ✓ (Follow) | Award notices | – | – | – | – | ✓ API | Free |
| GovWin IQ | ✓ Smart Search | – | Analyst status validation | ✓ incumbent | – | ✓ | ✓ Ask Dela | ✓ Smart Fit | – | Not public |
| SAP Ariba / Coupa / JAGGAER | Buyer suite | – | – | ✓ bid analysis | ✓ | ✓ | – | ✓ award recommendation | – | Enterprise |
| Tendium | ✓ matching | – | – | ✓ competitors | ✓ | ✓ | ✓ Ask Louie | ✓ checklist | – | – |
| Stotles | ✓ | ✓ | – | ✓ buyer spend | ✓ CRM | ✓ | ✓ cited | ✓ | ✓ CRM | Has Basic plan |
| Altura | Discovery module | – | – | – | ✓ Bid Book | ✓ | ✓ | ✓ | – | – |
| Brainial | Dashboard | ✓ | – | – | ✓ | ✓ cited | ✓ | ✓ | Integrations | – |

---

## 6. Roles and permissions

**Sourced models**
- **GePNIC/CPPP** [S29]:
  - A **Nodal Officer** (and sub-nodal officers) creates users and assigns them roles.
  - The assignable roles are **Tender Creator, Tender Publisher, Tender/Bid Opener, Tender Evaluator and Auditor**.
  - Bid openers must be named when the tender is published, and they decrypt the bids.
  - At the e-publishing stage, only the Creator and Publisher roles are needed.
- **GeM** [S30]:
  - A **Primary User** (usually the head of department) creates **Secondary Users**: **Buyer, Consignee, DDO, Paying Authority (PAO)**.
  - The Primary User cannot buy.
  - Separation of duties: the PAO/DDO role must go to someone other than the Buyer/Consignee.
  - GeM also publishes a Technical Evaluator guide.

**Proposed role set for our app (inferred):**

| Role | Scope |
|---|---|
| Super Admin | Platform-wide: feature flags, menu configuration, role templates, onboarding other admins |
| Org Admin (≈ Nodal Officer) | Manages users and roles within their organisation subtree |
| Tender Creator | Drafts tenders, corrigenda and AOC |
| Approver / Publisher | Approves and publishes; cannot be the creator of the same tender |
| Bid Opener | Assigned per tender at publish time; opens covers |
| Evaluator / Committee Member | Technical and financial scoring; QCBS score entry; conflict-of-interest declaration |
| Bidder Admin and Bidder Member | Vendor company profile, MSE/startup/MII documents, bids |
| Auditor | Read-only access to everything, plus the immutable audit log |
| Analyst / Viewer | Dashboards and search only |

**(inferred)** Implement this as RBAC permissions plus organisation and state scoping (attribute-based) and per-tender assignments. The admin-controlled menu and feature registry should be driven by those permissions. Enforce separation of duties: creator ≠ publisher ≠ opener on the same tender.

---

## 7. Prioritised features for our app

### P0: Must-have
1. **Tender model with CPPP-compatible fields** (§2): organisation tree, covers, fee/EMD with exemption flags, critical dates, documents.
2. **Faceted plus full-text search.** Facets: state, district, organisation, domain/sub-category, tender type, form of contract, value band, EMD, closing window, MSE exemption, status. Supported by every portal and aggregator.
3. **Saved searches, alerts and watchlists**, with email first. Supported by TED, SAM.gov and the aggregators.
4. **Corrigendum versioning with an old-vs-new diff.** BidAssist and SAM.gov both offer change tracking.
5. **Dashboards:** tenders by state and domain, "closing in N days" (a CPPP pattern), value pipeline, MSE share, award values.
6. **RBAC** with org/state scope, admin-configurable menus and feature flags, and an audit log (§6).
7. **Multi-step tender-creation wizard** that enforces GFR rules: 3-week minimum, EMD 2–5%, bid validity, pre-bid before opening.
8. **Bid lifecycle:**
   - bidder enrolment;
   - cover-wise bid submission;
   - staged opening;
   - technical evaluation, then financial evaluation;
   - L1 ranking or QCBS scoring;
   - AOC.
9. **Document storage** on S3, with version history.

### P1: Differentiating
1. **Award and competitor analytics:** L1 against estimate, winning margins, who-bids-where. BidAssist, TenderTiger and Bidspy sell this.
2. **Preference calculators:** MSE L1+15% matching, MII 20% margin and Class-I matching, EMD-exemption eligibility check.
3. **Bid/no-bid pipeline** (Kanban) with task owners and deadlines, like Altura's Bid Book and Tender247's workflow.
4. **Vendor compliance vault:** GST, PAN, Udyam, startup and ISO certificates, with expiry reminders.
5. **Bilingual UI** (English plus Hindi or a regional language). KPPP is bilingual and TenderTiger supports Hindi search.
6. **Public REST API and webhooks.**

### P2: AI features (RAG on ChromaDB, Bedrock)
1. **Natural-language search turned into filters** (BidAssist, GovWin Smart Search).
2. **Tender summary card:** scope, eligibility, EMD, key dates, risks (Tendium, GovWin, BidAssist).
3. **Eligibility and requirement extraction with page citations**, producing a **compliance matrix** with status and reasoning (Altura, Brainial, TenderTiger PQ).
4. **Go/no-go fit score** against the company profile: turnover, experience, certifications, state presence (GovWin Smart Fit, Tendium checklist).
5. **RAG chatbot**: general Q&A plus per-tender Q&A over its documents, with answers cited to the source (Ask Louie, Ask Dela, Stotles).
6. **Bid comparison and evaluation assistant** for evaluators (SAP Ariba Bid Analysis Agent).
7. **Draft responses and clarification questions** from a knowledge library of past bids (Altura, Brainial).
8. **MCP server** exposing tools such as search_tenders, get_tender, summarize, check_eligibility, compare_bids and get_award_history. TenderTiger already ships an MCP server, so the pattern has a market precedent.
9. **Keyword and synonym expansion** for alerts. BidAssist claims +65% recall.

---

## 8. Domain taxonomy (proposed)

**(inferred)** This is our own design. It follows CPV's division-level structure (e.g. 45 Construction work, 33 Medical equipment and pharmaceuticals, 72 IT services, 90 Sewage/refuse/cleaning/environmental) [S31], GePNIC's Product Category plus Sub category fields [S1], and the aggregator sector lists (e.g. TendersInfo's "Infrastructure & Construction", "IT & Digital Transformation", "Consultancy & Advisory") [S18]. Store an optional CPV code on each sub-category for cross-mapping.

| # | Domain | Sub-categories |
|---|---|---|
| 1 | Civil Works & Construction | Buildings · Roads & Highways · Bridges & Flyovers · Repairs & Maintenance · Interiors & Renovation |
| 2 | Water Supply, Irrigation & Sanitation | Water Supply Pipelines · Irrigation & Canals · Sewerage & STP · Dams & Reservoirs · Rural Water Schemes |
| 3 | Power & Electrical | Generation · Transmission & Distribution · Substations · Street Lighting · Electrical Maintenance |
| 4 | Renewable Energy & Efficiency | Solar (Rooftop/Parks) · Wind · Energy Storage · EV Charging · Energy Audits |
| 5 | IT, Software & Telecom | Software Development · Hardware & Peripherals · Networking & Data Centre · Cloud & Cybersecurity · Telecom & OFC |
| 6 | Healthcare & Medical | Medical Equipment · Drugs & Pharmaceuticals · Surgical Consumables · Diagnostics & Lab Services · Hospital Services |
| 7 | Transport & Logistics | Vehicle Hiring · Vehicle Procurement · Railways · Ports & Shipping · Aviation Services |
| 8 | Facility Management & Manpower | Housekeeping · Security Services · Manpower Outsourcing · Catering & Canteen · Horticulture |
| 9 | Environment & Waste Management | Solid Waste · Bio-Medical Waste · Pollution Control · Forestry & Plantation |
| 10 | Agriculture, Food & Allied | Seeds & Fertilisers · Agri Machinery · Food Grains & PDS · Dairy, Fisheries & Animal Husbandry · Cold Chain & Warehousing |
| 11 | Education, Research & Training | Lab & Scientific Equipment · Training Services · Books & Publications · E-learning & Smart Classrooms |
| 12 | Defence, Police & Public Safety | Defence Spares & Equipment · Surveillance & CCTV · Uniforms & Protective Gear · Fire & Rescue Equipment |
| 13 | Oil, Gas & Mining | Exploration Services · Pipelines · Refinery & Process Equipment · Mining Services |
| 14 | Industrial Machinery & Equipment | Pumps & Motors · Heavy Machinery · Tools & Spares · Lifts, HVAC & DG Sets |
| 15 | Office Supplies & Furniture | Stationery · Furniture · Office Equipment · Printing & Stationery Services |
| 16 | Consultancy & Professional Services | Engineering / PMC · DPR & Feasibility · Audit & Financial · Legal · Survey & GIS |
| 17 | Urban Development & Housing | Housing Schemes · Smart City Projects · Parks & Public Spaces · Municipal Services |
| 18 | Textiles, Handloom & Uniforms | Uniforms · Handloom & Khadi · Bedding & Linen · Tents & Tarpaulins |
| 19 | Chemicals & Laboratory Supplies | Lab Chemicals & Reagents · Industrial Chemicals · Gases · Glassware |
| 20 | Media, Events & Advertising | Advertising & Publicity · Event Management · Audio-Visual · Printing & Publication |
| 21 | Disposal, Auctions & Leasing | Scrap Sale · Forward Auctions · Lease/Rent of Property · Vehicle & Asset Disposal |

---

## 9. Sources
- [S1] CPPP e-Publishing "Tender Details" printout (ICMR-NITM, 2022): https://icmr.gov.in/icmrobject/custom_data/1703230037_bio_medical_waste_tender_epublishing_system_nitm.pdf
- [S2] GePNIC brochure / CPPP annual reports (via search): https://eprocure.gov.in/cppp/sites/default/files/brochure/GePNIC_Brochure.pdf ; https://www.nic.in/?p=7322 ; https://events.development.asia/system/files/materials/2018/12/201812-nic-and-overview-gepnic-system.pdf
- [S3] Punjab DIT, GePNIC: https://dit.punjab.gov.in/?p=977
- [S4] GFR 2017 amended to 31-07-2024: https://iitk.ac.in/centralstores/data/GFR_2017_Amended_upto_31-07-2024.pdf
- [S5] State portal list (aggregator): https://tenders.infralens.in/portals ; CPPP state listing: https://eprocure.gov.in/cppp/statetendersclosingbydays/by14days
- [S6] UP e-tender: https://upite.gov.in/Pages/etender.aspx
- [S7] KPPP: https://negd.gov.in/isl/Directory/statedata/389 ; https://www.deccanherald.com/india/karnataka/siddaramaiah-launches-new-procurement-portal-to-track-projects-2787032
- [S8] CPPP GeM tenders: https://eprocure.gov.in/cppp/gemtender
- [S9] GeM: https://www.zeebiz.com/economy-infra/news-major-changes-likely-in-government-e-marketplace-portal-500000-crore-gmv-recorded-in-fy26-10-things-to-know-393212 ; https://www.gktoday.in/government-e-marketplace-achieves-%e2%82%b918-4-lakh-crore-gmv ; https://pib.gov.in/FactsheetDetails.aspx?Id=150812
- [S10] PP-MII Order revision 04-06-2020: https://www.iitk.ac.in/centralstores/data/PP-MII-Order-dated-4th-June-2020-11-10-23.pdf
- [S11] MII margin/quantity split: https://tenders.bhel.com/sites/default/files/DoPIIT_MII_Circular-2024-07-27-04%3A02%3A07.pdf ; https://powermin.gov.in/sites/default/files/Public_Procurent_Preference_to_Make_in_India_to_provide_Purchase_Preference.pdf
- [S12] MSE Policy FAQs: https://www.dcmsme.gov.in/NewFAQs01022022.pdf ; https://www.vikaspedia.in/schemesall/schemes-for-entrepreneurs/procurement-and-marketing-support/public-procurement-policy-ppp-for-mses-order-2012
- [S13] DSC / bidder enrolment: https://www.startupindia.gov.in/content/dam/invest-india/Templates/public/Bidder_Enrollment_Steps.pdf ; https://online.dghindia.org/dsf/Files/pdf/DSC_Guide.pdf
- [S14] BidAssist: https://bidassist.com/
- [S15] TenderTiger: https://www.tendertiger.com/
- [S16] Tender247 (third-party): https://freedom251.com/apps/tender247/ ; https://www.positioniseverything.net/tools/tender247/
- [S17] TendersOnTime: https://www.tendersontime.com/about/ ; https://freedom251.com/apps/tendersontime/ ; https://www.businesswire.com/news/home/20210804005647/en/
- [S18] TendersInfo: https://www.tendersinfo.com/
- [S19] TED: https://ted.europa.eu/en/help/search-browse ; https://ted.europa.eu/en/simap/developers-corner-for-reusers
- [S20] SAM.gov: https://open.gsa.gov/api/get-opportunities-public-api/ ; https://www.va.gov/osdbu/faqs/sam_help.asp
- [S21] Deltek GovWin IQ: https://www.deltek.com/en/blog/artificial-intelligence-business-development-govwin-iq ; https://www.deltek.com/products/govwin-iq
- [S22] SAP Ariba: https://www.sap.com/ukraine/products/spend-management/bid-analysis-agent.html ; https://www.sap.com/topics/innovation-guide/h2
- [S23] Coupa: https://www.digitalcommerce360.com/2025/12/01/coupa-agentic-ai-features-procurement-platform/
- [S24] JAGGAER: https://www.jaggaer.com/need/ai-in-procurement
- [S25] Tendium: https://tendium.com/ ; https://tendium.com/product/louie
- [S26] Stotles: https://www.stotles.com/
- [S27] Altura: https://www.altura.io/en
- [S28] Brainial: https://www.brainial.com/
- [S29] CPPP guidelines/FAQ on roles: https://cbse.gov.in/cbsenew/documents/cppp_guidelines.pdf ; https://eprocure.gov.in/mmp/sites/default/files/eproc/CPPP-FAQs.pdf
- [S30] GeM roles: https://gem.gov.in/userFaqs ; https://dit.py.gov.in/sites/default/files/finance-gem-faq-21-09-2017.pdf ; https://assets-bg.gem.gov.in/resources/upload/shared_doc/technical-evaluator-v1_1654862832.pdf
- [S31] CPV: https://ted.europa.eu/en/simap/cpv ; https://eur-lex.europa.eu/eli/reg/2008/213/oj/eng

**Limitations:** Several government and vendor sites returned HTTP 403 to automated fetches. Those facts come from search-result excerpts (GePNIC coverage, GeM statistics, roles, MSE/MII details), and they should be re-verified before compliance use. No login-only pages were accessed.
