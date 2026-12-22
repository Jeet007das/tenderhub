"""Fictional demo tenders for local development (SEED_DEMO=true). Deterministic: random.Random(2026).

Run on startup when the tender table is empty, or by hand:
    .venv/bin/python -m tender_service.seed [--reset]
Every record is flagged is_demo. Dates are relative to "now" so the demo always has live tenders.
"""

from __future__ import annotations

import argparse
import asyncio
import logging
import math
import random
import uuid
from dataclasses import dataclass
from datetime import UTC, datetime, timedelta
from decimal import Decimal
from typing import Any

from sqlalchemy import delete, func, select
from tenderhub_common.db import Database
from tenderhub_common.demo import (
    BUYER_DEPARTMENTS,
    DEMO_USERS,
    MH_PWD,
    VENDOR_ORGS,
    DemoOrg,
    buyer_orgs,
    demo_uuid,
)
from tenderhub_common.reference import DOMAIN_BY_KEY, DOMAINS, STATE_BY_CODE, STATES

from .models import Bid, BoqItem, Clarification, Corrigendum, SavedSearch, Tender, Watch
from .rules import rank_bids

log = logging.getLogger("tender.seed")
TOTAL_TENDERS = 1800
MH_PWD_TENDERS = 40

# ---------------------------------------------------------------- templates

# (procurement_category, form_of_contract) per category; titles use {district}, {district2}, {state}, {n}, {km}...
SPEC: dict[str, dict[str, tuple[str, str, list[str]]]] = {
    "civil-works": {
        "Buildings": (
            "works",
            "item_rate",
            [
                "Construction of {floors}-storey government office complex at {district}",
                "Construction of primary health centre building at {district}",
                "Construction of new administrative building for tehsil office, {district}",
            ],
        ),
        "Bridges & Flyovers": (
            "works",
            "item_rate",
            [
                "Construction of high-level bridge across seasonal river near {district}",
                "Construction of four-lane flyover at {district} city junction",
            ],
        ),
        "Repair & Maintenance": (
            "works",
            "percentage",
            [
                "Annual repair and maintenance of government buildings in {district} division",
                "Structural repairs and waterproofing of district court building, {district}",
            ],
        ),
        "Interior Works": (
            "works",
            "lump_sum",
            [
                "Interior and furnishing works for new zilla parishad hall, {district}",
            ],
        ),
    },
    "roads-highways": {
        "New Roads": (
            "works",
            "item_rate",
            [
                "Construction of {km} km two-lane road connecting {district} and {district2}",
                "Construction of rural roads totalling {km} km in {district} block",
            ],
        ),
        "Resurfacing & Widening": (
            "works",
            "item_rate",
            [
                "Widening and strengthening of {km} km state highway section in {district}",
                "Resurfacing of urban roads within {district} municipal limits",
            ],
        ),
        "Road Safety & Signage": (
            "works",
            "item_rate",
            [
                "Road safety improvements and thermoplastic marking on {km} km of highways, {district}",
            ],
        ),
        "Toll & ITS": (
            "works",
            "epc",
            [
                "Supply, installation and O&M of intelligent traffic system on {district} bypass",
            ],
        ),
    },
    "water-sanitation": {
        "Pipelines": (
            "works",
            "item_rate",
            [
                "Laying of {km} km DI water supply pipeline for {district} town",
                "Replacement of old distribution network in {district} city (zone {n})",
            ],
        ),
        "Sewerage & STP": (
            "works",
            "epc",
            [
                "Construction of {mld} MLD sewage treatment plant at {district} with 5 years O&M",
                "Underground sewerage network for {district} town, phase {phase}",
            ],
        ),
        "Water Treatment Plants": (
            "works",
            "turnkey",
            [
                "Augmentation of {mld} MLD water treatment plant for {district} urban water supply",
            ],
        ),
        "Borewells & Pumps": (
            "works",
            "item_rate",
            [
                "Drilling of {n} borewells with solar pumps in drought-prone villages of {district}",
            ],
        ),
    },
    "electrical-power": {
        "Substations": (
            "works",
            "turnkey",
            [
                "Construction of 33/11 kV substation at {district} on turnkey basis",
            ],
        ),
        "Distribution Lines": (
            "works",
            "item_rate",
            [
                "Strengthening of 11 kV distribution network in {district} circle",
            ],
        ),
        "Street Lighting": (
            "works",
            "supply",
            [
                "Supply, installation and maintenance of {n00} LED street lights in {district}",
            ],
        ),
        "Transformers & Meters": (
            "goods",
            "supply",
            [
                "Supply of {n000} smart energy meters for {district} division",
                "Supply of distribution transformers for {district} rural feeders",
            ],
        ),
    },
    "renewable-energy": {
        "Solar Rooftop": (
            "works",
            "turnkey",
            [
                "Design, supply and installation of {kw} kWp rooftop solar on government buildings in {district}",
            ],
        ),
        "Solar Parks": (
            "works",
            "epc",
            [
                "Development of {mw} MW ground-mounted solar park at {district} (EPC)",
            ],
        ),
        "Wind Energy": (
            "works",
            "epc",
            [
                "Installation of {mw} MW wind-solar hybrid project in {district}",
            ],
        ),
        "EV Charging": (
            "works",
            "supply",
            [
                "Installation of {n} public EV charging stations across {district}",
            ],
        ),
    },
    "it-software": {
        "Software Development": (
            "services",
            "service",
            [
                "Development and maintenance of {state} {scheme} management system",
            ],
        ),
        "Cloud & Hosting": (
            "services",
            "service",
            [
                "Cloud hosting and managed services for {state} state data platform for 3 years",
            ],
        ),
        "e-Governance Portals": (
            "services",
            "service",
            [
                "Design and development of citizen services portal for {district} district administration",
            ],
        ),
        "Cybersecurity": (
            "services",
            "service",
            [
                "Security audit and SOC services for {state} government applications",
            ],
        ),
        "Data Centres": (
            "goods",
            "turnkey",
            [
                "Upgradation of {state} state data centre infrastructure",
            ],
        ),
    },
    "telecom": {
        "Optical Fibre": (
            "works",
            "item_rate",
            [
                "Laying of {km} km optical fibre cable for rural broadband in {district}",
            ],
        ),
        "Wi-Fi & LAN": (
            "goods",
            "supply",
            [
                "Campus Wi-Fi and LAN for district hospital and offices, {district}",
            ],
        ),
        "CCTV & Surveillance": (
            "goods",
            "turnkey",
            [
                "Supply and installation of {n00} CCTV cameras with command centre integration in {district}",
            ],
        ),
        "Network Equipment": (
            "goods",
            "supply",
            [
                "Supply of core and access network switches for {state} state wide area network",
            ],
        ),
    },
    "healthcare": {
        "Medical Equipment": (
            "goods",
            "supply",
            [
                "Supply, installation and commissioning of {n} ICU ventilators for hospitals in {state}",
                "Supply of 128-slice CT scan machine for District Hospital, {district}",
            ],
        ),
        "Medicines & Consumables": (
            "goods",
            "supply",
            [
                "Rate contract for essential medicines for health facilities in {district}",
            ],
        ),
        "Hospital Services": (
            "services",
            "service",
            [
                "Housekeeping, laundry and dietary services for District Hospital, {district}",
            ],
        ),
        "Diagnostics": (
            "services",
            "service",
            [
                "Diagnostic laboratory services for primary health centres in {district}",
            ],
        ),
    },
    "education": {
        "School Infrastructure": (
            "works",
            "item_rate",
            [
                "Construction of {n} additional classrooms in government schools of {district}",
            ],
        ),
        "Digital Classrooms": (
            "goods",
            "supply",
            [
                "Supply and installation of {n} smart classrooms in government schools of {district}",
            ],
        ),
        "Training Services": (
            "services",
            "service",
            [
                "Skill development training for {n00} youth in {district}",
            ],
        ),
        "Books & Learning Material": (
            "goods",
            "supply",
            [
                "Printing and supply of textbooks for classes 1 to 8, {state}",
            ],
        ),
    },
    "transport": {
        "Vehicles": (
            "goods",
            "supply",
            [
                "Supply of {n} ambulances for {state} emergency response services",
            ],
        ),
        "Fleet Hiring": (
            "services",
            "service",
            [
                "Hiring of {n} vehicles on monthly rental for district offices in {district}",
            ],
        ),
        "Logistics Services": (
            "services",
            "service",
            [
                "Warehousing and transportation of food grains for {district} district",
            ],
        ),
        "Bus Procurement": (
            "goods",
            "supply",
            [
                "Procurement of {n} electric buses for {district} city transport",
            ],
        ),
    },
    "railways": {
        "Track Works": (
            "works",
            "item_rate",
            [
                "Track renewal and ballast supply between {district} and {district2}",
            ],
        ),
        "Signalling & Telecom": (
            "works",
            "turnkey",
            [
                "Electronic interlocking and signalling works at {district} station yard",
            ],
        ),
        "Rolling Stock Components": (
            "goods",
            "supply",
            [
                "Supply of brake system components for metro rolling stock, {state}",
            ],
        ),
        "Station Works": (
            "works",
            "epc",
            [
                "Redevelopment of {district} station building and passenger amenities",
            ],
        ),
    },
    "defence-security": {
        "Security Services": (
            "services",
            "service",
            [
                "Provision of {n} security guards for government offices in {district}",
            ],
        ),
        "Surveillance Systems": (
            "goods",
            "turnkey",
            [
                "Perimeter surveillance system for {district} central jail",
            ],
        ),
        "Uniforms & Gear": (
            "goods",
            "supply",
            [
                "Supply of uniforms and protective gear for {state} police, {fy}",
            ],
        ),
        "Equipment": (
            "goods",
            "supply",
            [
                "Supply of fire and rescue equipment for {district} fire stations",
            ],
        ),
    },
    "agriculture": {
        "Irrigation Canals": (
            "works",
            "item_rate",
            [
                "Lining of {km} km distributary canal in {district} command area",
            ],
        ),
        "Seeds & Fertilisers": (
            "goods",
            "supply",
            [
                "Supply of certified seeds for kharif season to farmers in {district}",
            ],
        ),
        "Farm Machinery": (
            "goods",
            "supply",
            [
                "Supply of {n} tractors and implements for custom hiring centres, {state}",
            ],
        ),
        "Cold Storage": (
            "works",
            "turnkey",
            [
                "Construction of {n000} MT cold storage at {district} market yard",
            ],
        ),
    },
    "environment": {
        "Solid Waste Management": (
            "services",
            "service",
            [
                "Integrated solid waste management for {district} municipal council",
            ],
        ),
        "Afforestation": (
            "works",
            "item_rate",
            [
                "Afforestation of {n00} hectares under compensatory plantation in {district}",
            ],
        ),
        "Pollution Monitoring": (
            "goods",
            "supply",
            [
                "Supply of {n} continuous ambient air quality monitoring stations for {state}",
            ],
        ),
        "Biomedical Waste": (
            "services",
            "service",
            [
                "Common biomedical waste treatment services for {district}",
            ],
        ),
    },
    "facility-management": {
        "Housekeeping": ("services", "service", ["Housekeeping services for {district} collectorate complex"]),
        "Manpower Supply": (
            "services",
            "service",
            [
                "Outsourcing of {n} data entry operators for district offices in {district}",
            ],
        ),
        "Catering": ("services", "service", ["Catering services for government hostels in {district}"]),
        "Annual Maintenance Contracts": (
            "services",
            "service",
            [
                "Comprehensive AMC of lifts and HVAC systems in government buildings, {district}",
            ],
        ),
    },
    "consultancy": {
        "DPR Preparation": (
            "consultancy",
            "lump_sum",
            [
                "Preparation of detailed project report for {district} ring road",
            ],
        ),
        "Project Management": (
            "consultancy",
            "lump_sum",
            [
                "Project management consultancy for urban infrastructure projects in {district}",
            ],
        ),
        "Audit & Accounts": (
            "consultancy",
            "lump_sum",
            [
                "Statutory audit of {state} state society accounts for {fy}",
            ],
        ),
        "Legal Services": (
            "consultancy",
            "service",
            [
                "Empanelment of legal consultants for {state} government departments",
            ],
        ),
    },
    "smart-city": {
        "Command & Control Centres": (
            "goods",
            "turnkey",
            [
                "Integrated command and control centre for {district} city",
            ],
        ),
        "Smart Parking": (
            "services",
            "service",
            [
                "Smart parking management system for {district} city on PPP basis",
            ],
        ),
        "Urban Mobility": ("services", "service", ["Public bicycle sharing system for {district} city"]),
        "Parks & Beautification": (
            "works",
            "item_rate",
            [
                "Development of riverfront park and beautification at {district}",
            ],
        ),
    },
    "mining-minerals": {
        "Excavation": ("works", "item_rate", ["Overburden removal and mining operations at {district} mineral block"]),
        "Mineral Transport": (
            "services",
            "service",
            [
                "Transportation of minerals from {district} mines to railway siding",
            ],
        ),
        "Exploration & Survey": (
            "consultancy",
            "lump_sum",
            [
                "Geological exploration and drone survey of mineral blocks in {district}",
            ],
        ),
    },
    "oil-gas": {
        "Pipelines": ("works", "epc", ["Laying of {km} km steel gas pipeline in {district} geographical area"]),
        "Refinery Maintenance": (
            "services",
            "service",
            [
                "Annual turnaround maintenance services for process units, {state}",
            ],
        ),
        "City Gas Distribution": (
            "works",
            "epc",
            [
                "City gas distribution network with {n000} domestic connections in {district}",
            ],
        ),
    },
    "housing": {
        "Affordable Housing": ("works", "epc", ["Construction of {n00} affordable housing units at {district}"]),
        "Staff Quarters": ("works", "item_rate", ["Construction of Type-III staff quarters for {district} police"]),
        "Township Development": (
            "works",
            "epc",
            [
                "Development of integrated township infrastructure at {district}",
            ],
        ),
    },
    "office-supplies": {
        "Stationery": ("goods", "supply", ["Rate contract for office stationery for {state} secretariat"]),
        "Printing": ("goods", "supply", ["Printing of forms and registers for {district} district administration"]),
        "Furniture": ("goods", "supply", ["Supply of modular office furniture for {district} collectorate"]),
        "IT Peripherals": (
            "goods",
            "supply",
            [
                "Supply of {n00} desktop computers and printers for {district} offices",
            ],
        ),
    },
    "tourism-culture": {
        "Heritage Restoration": (
            "works",
            "item_rate",
            [
                "Conservation and restoration of heritage monument at {district}",
            ],
        ),
        "Events & Exhibitions": ("services", "service", ["Event management for {state} tourism festival {year}"]),
        "Tourism Infrastructure": (
            "works",
            "item_rate",
            [
                "Development of tourist amenities and signage at {district}",
            ],
        ),
    },
}

# BOQ item pools per domain: (description, unit, base rate in INR).
BOQ: dict[str, list[tuple[str, str, float]]] = {
    "civil-works": [
        ("Earthwork in excavation in all kinds of soil", "Cum", 320),
        ("PCC M15 in foundations", "Cum", 6100),
        ("RCC M25 in columns, beams and slabs", "Cum", 8900),
        ("Reinforcement steel Fe500D", "MT", 79000),
        ("Brick masonry in CM 1:6", "Cum", 6900),
        ("12 mm cement plaster", "Sqm", 340),
        ("Vitrified tile flooring", "Sqm", 1350),
        ("Acrylic emulsion painting", "Sqm", 180),
    ],
    "roads-highways": [
        ("Granular sub-base", "Cum", 1650),
        ("Wet mix macadam", "Cum", 2100),
        ("Dense bituminous macadam", "Cum", 9800),
        ("Bituminous concrete", "Cum", 11800),
        ("Precast kerb", "Rmt", 650),
        ("Thermoplastic road marking", "Sqm", 780),
        ("Retro-reflective signage boards", "Nos", 9500),
    ],
    "water-sanitation": [
        ("DI K7 pipes 300 mm, laying and jointing", "Rmt", 6200),
        ("HDPE PE100 pipes 160 mm", "Rmt", 1450),
        ("Sluice valves 300 mm", "Nos", 68000),
        ("Excavation for pipe trenches", "Cum", 380),
        ("Submersible pump sets 15 HP", "Nos", 185000),
        ("RCC sump and pump house", "Cum", 9400),
    ],
    "electrical-power": [
        ("10 MVA power transformer", "Nos", 9500000),
        ("ACSR Dog conductor", "Km", 145000),
        ("PSC poles 9 m", "Nos", 7200),
        ("LED street light fitting 90 W", "Nos", 6400),
        ("Smart energy meter, single phase", "Nos", 4100),
        ("Earthing set", "Set", 9800),
    ],
    "renewable-energy": [
        ("Mono-PERC solar PV modules", "kWp", 24000),
        ("Grid-tied string inverters", "kW", 6500),
        ("Module mounting structures", "kWp", 5200),
        ("60 kW DC fast charger", "Nos", 1650000),
        ("DC and AC cabling", "Rmt", 420),
    ],
    "it-software": [
        ("Software development and customisation", "Man-month", 210000),
        ("Annual maintenance and support", "Year", 3500000),
        ("Cloud compute and storage", "VM-month", 18000),
        ("Application security audit", "Application", 240000),
        ("Rack servers", "Nos", 850000),
    ],
    "telecom": [
        ("24F optical fibre cable", "Km", 98000),
        ("40 mm HDPE duct", "Km", 115000),
        ("Enterprise Wi-Fi access points", "Nos", 42000),
        ("Layer-3 network switches", "Nos", 380000),
        ("IP CCTV cameras 4 MP", "Nos", 18500),
        ("Network video recorders", "Nos", 210000),
    ],
    "healthcare": [
        ("ICU ventilator", "Nos", 1450000),
        ("Multipara patient monitor", "Nos", 185000),
        ("Essential medicines", "Lot", 2500000),
        ("Surgical consumables", "Lot", 1200000),
        ("Laboratory tests", "Test", 320),
    ],
    "education": [
        ("Interactive flat panel 75 inch", "Nos", 165000),
        ("Student laptops", "Nos", 52000),
        ("Classroom furniture sets", "Set", 14500),
        ("Skill training per candidate", "Candidate", 16000),
        ("Textbooks", "Nos", 75),
    ],
    "transport": [
        ("Type-B ambulance", "Nos", 2650000),
        ("Vehicle hire with driver", "Vehicle-month", 52000),
        ("Transportation of food grains", "MT-km", 4.2),
        ("12 m electric bus", "Nos", 14500000),
    ],
    "railways": [
        ("60 kg rails", "MT", 72000),
        ("PSC sleepers", "Nos", 3400),
        ("Track ballast", "Cum", 1650),
        ("Electronic interlocking signal units", "Nos", 1850000),
    ],
    "defence-security": [
        ("Armed security guard", "Man-month", 28000),
        ("Uniform sets", "Set", 6500),
        ("Thermal imaging cameras", "Nos", 420000),
        ("Fire tender vehicle", "Nos", 6500000),
    ],
    "agriculture": [
        ("Canal lining with M15 concrete", "Sqm", 780),
        ("Certified seeds", "Quintal", 6800),
        ("45 HP tractors with implements", "Nos", 980000),
        ("Cold storage chambers", "Nos", 4800000),
    ],
    "environment": [
        ("Door-to-door waste collection and transport", "MT", 2100),
        ("Plantation with 3 years maintenance", "Hectare", 210000),
        ("Ambient air quality monitoring station", "Nos", 6800000),
        ("Biomedical waste treatment", "Kg", 38),
    ],
    "facility-management": [
        ("Housekeeping staff", "Man-month", 21000),
        ("Data entry operators", "Man-month", 24000),
        ("Meals", "Plate", 95),
        ("Comprehensive AMC of lifts and HVAC", "Year", 1800000),
    ],
    "consultancy": [
        ("Key experts", "Man-month", 320000),
        ("Support staff", "Man-month", 110000),
        ("Reports and drawings", "Nos", 250000),
    ],
    "smart-city": [
        ("Video wall system", "Nos", 8500000),
        ("Smart parking sensors", "Nos", 14000),
        ("Bicycles with docking stations", "Nos", 32000),
        ("Landscaping and hardscape", "Sqm", 2400),
    ],
    "mining-minerals": [
        ("Overburden removal", "Cum", 145),
        ("Mineral transportation", "MT-km", 3.6),
        ("Exploratory drilling", "m", 5200),
    ],
    "oil-gas": [
        ("Steel line pipe 12 inch", "Km", 9800000),
        ("MDPE pipe 125 mm", "Km", 1450000),
        ("Domestic PNG connections", "Nos", 7800),
    ],
    "housing": [
        ("RCC M25", "Cum", 8900),
        ("Reinforcement steel", "MT", 79000),
        ("AAC block masonry", "Cum", 6200),
        ("Vitrified flooring", "Sqm", 1250),
        ("Internal electrification", "Unit", 68000),
    ],
    "office-supplies": [
        ("Office stationery", "Lot", 850000),
        ("Printing of registers", "Nos", 145),
        ("Modular workstations", "Nos", 48000),
        ("Desktop computers", "Nos", 58000),
        ("Laser printers", "Nos", 24000),
    ],
    "tourism-culture": [
        ("Conservation works on stone masonry", "Sqm", 9800),
        ("Event management", "Lot", 4500000),
        ("Tourist amenity blocks", "Nos", 3800000),
    ],
}

TAGS: dict[str, list[str]] = {
    "civil-works": ["construction", "building"],
    "roads-highways": ["road", "highway"],
    "water-sanitation": ["water supply", "sewerage"],
    "electrical-power": ["power", "electrical"],
    "renewable-energy": ["solar", "green energy"],
    "it-software": ["software", "e-governance"],
    "telecom": ["network", "connectivity"],
    "healthcare": ["hospital", "medical"],
    "education": ["schools", "education"],
    "transport": ["vehicles", "logistics"],
    "railways": ["railway", "metro"],
    "defence-security": ["security", "police"],
    "agriculture": ["agriculture", "irrigation"],
    "environment": ["environment", "waste"],
    "facility-management": ["manpower", "facility"],
    "consultancy": ["consultancy", "advisory"],
    "smart-city": ["smart city", "urban"],
    "mining-minerals": ["mining", "minerals"],
    "oil-gas": ["gas", "pipeline"],
    "housing": ["housing", "residential"],
    "office-supplies": ["office", "supplies"],
    "tourism-culture": ["tourism", "heritage"],
}

VALUE_RANGE = {
    "works": (2_500_000, 1_500_000_000),
    "goods": (500_000, 400_000_000),
    "services": (1_000_000, 250_000_000),
    "consultancy": (500_000, 80_000_000),
}
WORK_DAYS = {"works": (180, 730), "goods": (30, 150), "services": (365, 1095), "consultancy": (90, 365)}
STATE_WEIGHT = {
    "UP": 16,
    "MH": 12,
    "BR": 9,
    "WB": 8,
    "MP": 7,
    "TN": 7,
    "RJ": 7,
    "KA": 6,
    "GJ": 6,
    "AP": 5,
    "OD": 4,
    "TG": 4,
    "KL": 4,
    "JH": 3,
    "AS": 3,
    "PB": 3,
    "CG": 3,
    "HR": 3,
    "DL": 3,
    "JK": 2,
    "UK": 2,
    "HP": 2,
}
DEPT_ABBR = {
    "pwd": "PWD",
    "health": "HFW",
    "water": "WRD",
    "urban": "UDD",
    "power": "DISCOM",
    "edu": "SED",
    "it": "ITEG",
}
FALLBACK_DEPTS = {"railways": ["urban", "pwd"], "mining-minerals": ["pwd"], "oil-gas": ["power"]}
DESIGNATIONS = [
    "Executive Engineer",
    "Superintending Engineer",
    "Deputy Director",
    "Procurement Officer",
    "Chief Engineer",
    "Project Director",
]
CONTACTS = [
    "Anil Kumar",
    "Sunita Sharma",
    "Ravi Shankar",
    "Priya Menon",
    "Vikram Singh",
    "Lakshmi Iyer",
    "Manoj Tiwari",
    "Farhan Ali",
    "Deepa Nair",
    "Suresh Rao",
    "Kavita Joshi",
    "Rajesh Patel",
    "Ananya Das",
    "Harpreet Kaur",
    "Imran Sheikh",
    "Pooja Kulkarni",
    "Gopal Reddy",
    "Meenakshi Pillai",
    "Arvind Mishra",
    "Nisha Bansal",
]
SCHEMES = [
    "scholarship",
    "land records",
    "e-office",
    "grievance redressal",
    "public distribution",
    "building permission",
    "pension disbursement",
    "hospital information",
]
BANKS = ["State Bank of India", "Bank of Baroda", "Punjab National Bank", "Canara Bank", "HDFC Bank", "ICICI Bank"]
COMPETITOR_PREFIX = [
    "Shree",
    "Om",
    "Navbharat",
    "Pragati",
    "Sai",
    "Vijay",
    "Unnati",
    "Apex",
    "Prime",
    "Trident",
    "Sagar",
    "Kailash",
    "Utkal",
    "Shivam",
    "Mangal",
    "Disha",
    "Akash",
    "Sunrise",
    "Pioneer",
    "Ganesh",
]
COMPETITOR_WORD = {
    "works": ["Constructions", "Infratech", "Engineers", "Builders"],
    "goods": ["Enterprises", "Traders", "Industries", "Technologies"],
    "services": ["Services", "Solutions", "Facility Management", "Technologies"],
    "consultancy": ["Consultants", "Associates", "Advisory", "Engineering Consultants"],
}
COMPETITOR_SUFFIX = ["Pvt Ltd", "LLP", "& Co", "Ltd"]
QUESTIONS = [
    (
        "Can the bid submission deadline be extended by two weeks?",
        "No extension is planned now. Any change will be notified through a corrigendum.",
    ),
    (
        "Is a joint venture allowed for this tender?",
        "Yes, a joint venture of up to two partners is allowed. "
        "The lead partner must meet 60% of the turnover criterion.",
    ),
    (
        "Does the EMD exemption apply to DPIIT-recognised startups?",
        "Yes. DPIIT-recognised startups are exempt from EMD on submitting the recognition certificate.",
    ),
    (
        "Should BOQ rates include transportation to site?",
        "Yes. Rates must include transportation, loading and unloading up to the site.",
    ),
    ("Is a site visit mandatory before bidding?", "A site visit is recommended but not mandatory."),
    (
        "Please share the drawings referred to in the technical specification.",
        "The drawings are attached as Annexure B in the tender documents.",
    ),
    (
        "Can experience as a sub-contractor be counted for the similar-work criterion?",
        "Yes, if supported by a completion certificate from the principal employer.",
    ),
]


def _log_uniform(rng: random.Random, low: float, high: float) -> float:
    return math.exp(rng.uniform(math.log(low), math.log(high)))


def _round_value(value: float) -> Decimal:
    step = 100_000 if value > 10_000_000 else 1_000
    return Decimal(int(round(value / step) * step))


def _fy(at: datetime) -> str:
    start = at.year if at.month >= 4 else at.year - 1
    return f"{start}-{str(start + 1)[2:]}"


@dataclass
class Plan:
    status: str
    buyer: DemoOrg
    dept: str
    state_code: str
    domain_key: str
    sahyadri: str | None = None  # draft | submitted | withdrawn | qualified | disqualified | win | lose | rank2


class Seeder:
    def __init__(self, at: datetime) -> None:
        self.rng = random.Random(2026)
        self.at = at
        self.sequence: dict[str, int] = {}
        self.buyers = {(o.state_code, o.key.split(":")[2]): o for o in buyer_orgs()}
        self.depts_for_domain: dict[str, list[str]] = {}
        for key, _, domains in BUYER_DEPARTMENTS:
            for d in domains:
                self.depts_for_domain.setdefault(d, []).append(key)
        for d, depts in FALLBACK_DEPTS.items():
            self.depts_for_domain.setdefault(d, depts)
        self.competitors = self._competitors()
        self.sahyadri = next(o for o in VENDOR_ORGS if o.key == "vendor:sahyadri")
        self.users = {u.org_key: u for u in DEMO_USERS if u.role == "bidder"}
        self.officer = next(u for u in DEMO_USERS if u.role == "procurement_officer")
        self.tenders: list[Tender] = []
        self.bids: list[Bid] = []

    # ---------- reference data helpers

    def _competitors(self) -> dict[str, list[tuple[str, bool]]]:
        pool: dict[str, list[tuple[str, bool]]] = {}
        used: set[str] = set()
        for category, words in COMPETITOR_WORD.items():
            names: list[tuple[str, bool]] = []
            while len(names) < 30:
                prefix, suffix = self.rng.choice(COMPETITOR_PREFIX), self.rng.choice(words)
                name = f"{prefix} {suffix} {self.rng.choice(COMPETITOR_SUFFIX)}"
                if name not in used:
                    used.add(name)
                    names.append((name, self.rng.random() < 0.4))
            pool[category] = names
        return pool

    def _state(self) -> str:
        codes = [s.code for s in STATES]
        return self.rng.choices(codes, weights=[STATE_WEIGHT.get(c, 1) for c in codes])[0]

    def _reference(self, state: str, dept: str, at: datetime) -> str:
        prefix = f"{state}/{DEPT_ABBR[dept]}/{_fy(at)}/"
        self.sequence[prefix] = self.sequence.get(prefix, 0) + self.rng.randint(1, 4)
        return f"{prefix}{self.sequence[prefix]:04d}"

    # ---------- plans

    def plans(self) -> list[Plan]:
        plans: list[Plan] = []
        mh_status = (
            ["draft"] * 6
            + ["published"] * 14
            + ["closed"] * 5
            + ["under_evaluation"] * 4
            + ["awarded"] * 9
            + ["cancelled"] * 2
        )
        mh_sahyadri: dict[int, str] = {
            6: "draft",
            7: "submitted",
            8: "submitted",
            9: "withdrawn",
            20: "submitted",
            21: "submitted",
            22: "submitted",
            25: "qualified",
            26: "qualified",
            27: "disqualified",
            28: "rank2",
            29: "win",
            30: "win",
            31: "win",
            32: "win",
            33: "lose",
            34: "lose",
            35: "lose",
            36: "lose",
        }
        mh_domains = ["civil-works", "roads-highways", "civil-works", "housing"]
        for i, status in enumerate(mh_status):
            plans.append(Plan(status, MH_PWD, "pwd", "MH", mh_domains[i % len(mh_domains)], mh_sahyadri.get(i)))
        statuses = ["published", "closed", "under_evaluation", "awarded", "cancelled", "draft"]
        weights = [45, 8, 7, 25, 5, 10]
        domain_keys = [d.key for d in DOMAINS]
        domain_weights = [
            3
            if k in ("civil-works", "roads-highways", "water-sanitation", "it-software")
            else 2
            if k in ("healthcare", "electrical-power", "education", "facility-management")
            else 1
            for k in domain_keys
        ]
        while len(plans) < TOTAL_TENDERS:
            state = self._state()
            domain = self.rng.choices(domain_keys, weights=domain_weights)[0]
            dept = self.rng.choice(self.depts_for_domain[domain])
            buyer = self.buyers[(state, dept)]
            if buyer.id == MH_PWD.id:
                continue
            plans.append(Plan(self.rng.choices(statuses, weights=weights)[0], buyer, dept, state, domain))
        return plans

    # ---------- tenders

    def _dates(self, status: str) -> dict[str, Any]:
        rng, at = self.rng, self.at
        day = timedelta(days=1)
        if status == "draft":
            created = at - rng.uniform(0, 20) * day
            end = at + rng.uniform(25, 50) * day
            return {
                "created_at": created,
                "published_at": None,
                "bid_submission_end": end,
                "bid_opening_at": end + timedelta(hours=26),
            }
        if status == "published":
            published = at - rng.uniform(1, 30) * day
            end = max(at + rng.uniform(1, 45) * day, published + rng.uniform(21, 30) * day)
        elif status in ("closed", "under_evaluation"):
            end = at - rng.uniform(1 if status == "closed" else 6, 12 if status == "closed" else 40) * day
            published = end - rng.uniform(21, 40) * day
        elif status == "awarded":
            published = at - rng.uniform(70, 425) * day
            end = published + rng.uniform(21, 45) * day
        else:  # cancelled
            published = at - rng.uniform(10, 300) * day
            end = published + rng.uniform(21, 40) * day
        end = end.replace(hour=15, minute=0, second=0, microsecond=0)
        opening = end + timedelta(hours=rng.choice([1, 2, 24, 26]))
        prebid = published + rng.uniform(5, 9) * day
        return {
            "created_at": published - rng.uniform(1, 10) * day,
            "published_at": published,
            "doc_download_start": published,
            "doc_download_end": end,
            "clarification_start": published,
            "clarification_end": end - timedelta(days=3),
            "bid_submission_start": published,
            "bid_submission_end": end,
            "bid_opening_at": opening,
            "prebid_meeting_at": prebid.replace(hour=11, minute=0, second=0, microsecond=0) if prebid < end else None,
        }

    def _title(self, template: str, state: str, district: str, district2: str, at: datetime) -> str:
        rng = self.rng
        return template.format(
            district=district,
            district2=district2,
            state=STATE_BY_CODE[state].name,
            n=rng.randint(4, 60),
            n00=rng.randint(2, 40) * 100,
            n000=rng.randint(2, 50) * 1000,
            km=rng.randint(5, 120),
            mld=rng.choice([5, 10, 15, 25, 40, 60]),
            kw=rng.choice([100, 250, 500, 1000]),
            mw=rng.choice([5, 10, 25, 50]),
            floors=rng.randint(3, 9),
            phase=rng.choice(["I", "II", "III"]),
            scheme=rng.choice(SCHEMES),
            fy=_fy(at),
            year=at.year,
        )

    def tender(self, plan: Plan) -> Tender:
        rng = self.rng
        state = STATE_BY_CODE[plan.state_code]
        domain = DOMAIN_BY_KEY[plan.domain_key]
        category = rng.choice(list(SPEC[domain.key]))
        procurement, form, templates = SPEC[domain.key][category]
        district = rng.choice(state.districts)
        others = [d for d in state.districts if d != district]
        district2 = rng.choice(others) if others else f"{district} bypass"
        dates = self._dates(plan.status)
        when = dates["published_at"] or dates["created_at"]
        title = self._title(rng.choice(templates), state.code, district, district2, when)

        low, high = VALUE_RANGE[procurement]
        if plan.buyer.id == MH_PWD.id:
            low = 20_000_000
        target = _log_uniform(rng, low, high)
        pool = BOQ[domain.key]
        lines = rng.sample(pool, k=min(len(pool), rng.randint(3, 6)))
        raw = [(desc, unit, rate, rng.uniform(1, 10)) for desc, unit, rate in lines]
        raw_total = sum(rate * weight for _, _, rate, weight in raw)
        scale = (target / 1.18) / raw_total
        boq = []
        for n, (desc, unit, rate, weight) in enumerate(raw, start=1):
            quantity = max(1.0, round(weight * scale, 1 if weight * scale < 100 else 0))
            boq.append(
                BoqItem(
                    line_no=n,
                    item_code=f"{n}.{rng.randint(1, 9)}",
                    description=desc,
                    unit=unit,
                    quantity=Decimal(str(quantity)),
                    estimated_rate=Decimal(str(round(rate, 2))),
                    gst_pct=Decimal(18),
                )
            )
        boq_total = sum(float(b.quantity) * float(b.estimated_rate) for b in boq) * 1.18
        estimated = _round_value(boq_total)
        value_cr = float(estimated) / 10_000_000

        emd_pct = rng.choice([2, 2, 2.5, 3, 5])
        emd = _round_value(float(estimated) * emd_pct / 100) if rng.random() > 0.08 else Decimal(0)
        tender_type = "open"
        roll = rng.random()
        if procurement == "consultancy" or (domain.key == "it-software" and roll < 0.4):
            tender_type = "rfp"
        elif roll < 0.10:
            tender_type = "limited"
        elif roll < 0.13 and value_cr > 50:
            tender_type = "global"
        elif roll < 0.18 and procurement == "goods" and value_cr < 1:
            tender_type = "rfq"
        elif roll < 0.20 and procurement == "goods":
            tender_type = "reverse_auction"
        qcbs = procurement == "consultancy" or (domain.key in ("it-software", "smart-city") and rng.random() < 0.5)
        tech_weight = rng.choice([70, 80]) if qcbs else None
        min_turnover = round(max(0.1, value_cr * rng.uniform(0.25, 0.4)), 2)
        similar = round(max(0.05, value_cr * rng.uniform(0.3, 0.5)), 2)
        experience = rng.randint(3, 7)
        eligibility = [
            {
                "id": "fin-1",
                "type": "financial",
                "mandatory": True,
                "description": (
                    f"Average annual turnover of at least ₹{min_turnover:g} Cr in the last three financial years."
                ),
            },
            {
                "id": "tech-1",
                "type": "technical",
                "mandatory": True,
                "description": (
                    f"Completed at least one similar work of ₹{similar:g} Cr or more in the last seven years."
                ),
            },
            {
                "id": "tech-2",
                "type": "technical",
                "mandatory": False,
                "description": f"At least {experience} years of experience in {domain.name.lower()}.",
            },
            {"id": "legal-1", "type": "legal", "mandatory": True, "description": "Valid GST registration and PAN."},
            {
                "id": "legal-2",
                "type": "legal",
                "mandatory": True,
                "description": "Not blacklisted or debarred by any central or state government organisation.",
            },
        ]
        if procurement == "works":
            eligibility.append(
                {
                    "id": "legal-3",
                    "type": "legal",
                    "mandatory": True,
                    "description": (
                        f"Registered contractor in the appropriate class with {state.name} PWD or equivalent."
                    ),
                }
            )
        elif procurement == "goods":
            eligibility.append(
                {
                    "id": "tech-3",
                    "type": "technical",
                    "mandatory": False,
                    "description": "ISO 9001 certified manufacturer or authorised dealer.",
                }
            )
        covers = 2 if procurement != "goods" or value_cr > 0.25 else 1
        mii = "class_1" if procurement == "goods" and rng.random() < 0.3 else "none"
        mse = procurement in ("goods", "services") and rng.random() < 0.5
        period_low, period_high = WORK_DAYS[procurement]
        dept_name = next(name for key, name, _ in BUYER_DEPARTMENTS if key == plan.dept)
        designation = rng.choice(DESIGNATIONS)
        contact = rng.choice(CONTACTS)
        reference = self._reference(state.code, plan.dept, when)
        tags = list(TAGS.get(domain.key, []))
        if emd == 0 or rng.random() < 0.8:
            tags.append("msme-friendly")
        if mii != "none":
            tags.append("make-in-india")
        description = (
            f"{title}. The work is in {district} district, {state.name}. "
            f"{dept_name}, {state.name} invites online bids from eligible bidders under the "
            f"{'two' if covers == 2 else 'single'}-cover system. "
            f"Scope covers {category.lower()} as detailed in the bill of quantities and technical specifications, "
            f"including supply, execution, testing and handing over. "
            f"Period of work is about {rng.randint(period_low, period_high)} days from the letter of award. "
            f"Bidders must meet the eligibility criteria and upload all documents before the deadline."
        )
        tender = Tender(
            id=demo_uuid("tender", reference),
            reference_no=reference,
            title=title[:300],
            summary=f"{category} in {district}, {state.name}. Estimated value ₹{value_cr:,.2f} Cr.",
            description=description,
            buyer_org_id=plan.buyer.id,
            buyer_org_name=plan.buyer.name,
            department=f"{district} Division",
            inviting_authority_name=f"{designation}, {plan.buyer.name}",
            inviting_authority_address=f"{district} Division Office, {district}, {state.name}",
            state_code=state.code,
            district=district,
            city=district,
            domain_key=domain.key,
            category=category,
            procurement_category=procurement,
            tender_type=tender_type,
            form_of_contract=form,
            covers=covers,
            cover_details=[
                {"no": 1, "name": "Fee/PreQual/Technical", "doc_types": ".pdf"},
                {"no": 2, "name": "Finance", "doc_types": ".pdf,.xls"},
            ][:covers]
            if covers == 2
            else [{"no": 1, "name": "Technical and Finance", "doc_types": ".pdf,.xls"}],
            evaluation_method="qcbs" if qcbs else "l1",
            tech_weight=tech_weight,
            fin_weight=100 - tech_weight if tech_weight else None,
            min_tech_score=70 if qcbs else None,
            reverse_auction=tender_type == "reverse_auction",
            estimated_value=estimated,
            currency="INR",
            tender_fee=Decimal(0) if rng.random() < 0.8 else Decimal(rng.choice([500, 1000, 2500, 5000])),
            tender_fee_exempt_allowed=True,
            emd_amount=emd,
            emd_type="fixed",
            emd_percentage=Decimal(str(emd_pct)) if emd else None,
            emd_exempt_allowed=rng.random() < 0.85,
            bid_securing_declaration=emd == 0,
            performance_security_pct=Decimal(rng.choice([3, 5]))
            if procurement != "works"
            else Decimal(rng.choice([3, 5, 10])),
            bid_validity_days=rng.choice([90, 120, 180]),
            period_of_work_days=rng.randint(period_low, period_high),
            mse_preference=mse,
            mii_class_required=mii,
            startup_relaxation=rng.random() < 0.3,
            min_turnover_cr=Decimal(str(min_turnover)),
            min_experience_years=experience,
            similar_work_value_cr=Decimal(str(similar)),
            eligibility=eligibility,
            prebid_meeting_place=f"Conference hall, {district} Division Office"
            if dates.get("prebid_meeting_at")
            else None,
            bid_opening_place=f"{district} Division Office (online)",
            contact_name=contact,
            contact_email=f"tenders.{plan.dept}.{state.code.lower()}@demo.example",
            contact_phone=f"+91-{rng.randint(20, 99)}-{rng.randint(2000000, 2999999)}",
            tags=tags,
            tags_text=" ".join(tags),
            status=plan.status,
            financial_opened=False,
            views=rng.randint(5, 2500) if plan.status != "draft" else 0,
            is_demo=True,
            created_by=self.officer.id if plan.buyer.id == MH_PWD.id else None,
            created_by_name=self.officer.full_name if plan.buyer.id == MH_PWD.id else contact,
            updated_at=dates["published_at"] or dates["created_at"],
            version=1,
            boq=boq,
            documents=[],
            corrigenda=[],
            **dates,
        )
        if plan.status == "cancelled":
            tender.cancel_reason = rng.choice(
                [
                    "Cancelled due to change in project scope.",
                    "Cancelled as fewer than three bids were received.",
                    "Cancelled on administrative grounds; will be re-tendered.",
                ]
            )
        return tender

    # ---------- bids

    def _bidders(self, tender: Tender, plan: Plan) -> list[tuple[uuid.UUID, str, bool]]:
        rng = self.rng
        matching = [o for o in VENDOR_ORGS if tender.domain_key in o.domains and o.key != "vendor:sahyadri"]
        chosen = [o for o in matching if rng.random() < 0.5]
        bidders = [(o.id, o.name, o.msme) for o in chosen]
        if plan.sahyadri or (
            tender.domain_key in self.sahyadri.domains and rng.random() < (0.6 if tender.state_code == "MH" else 0.2)
        ):
            bidders.append((self.sahyadri.id, self.sahyadri.name, self.sahyadri.msme))
        wanted = rng.randint(2, 9)
        pool = list(self.competitors[tender.procurement_category or "works"])
        rng.shuffle(pool)
        for name, msme in pool:
            if len(bidders) >= wanted:
                break
            bidders.append((demo_uuid("org", f"competitor:{name}"), name, msme))
        return bidders

    def _bid(self, tender: Tender, org_id: uuid.UUID, name: str, msme: bool, factor: float, status: str) -> Bid:
        rng = self.rng
        items, quoted, gst = [], Decimal(0), Decimal(0)
        for line in tender.boq:
            rate = (line.estimated_rate * Decimal(str(round(factor * rng.uniform(0.97, 1.03), 4)))).quantize(
                Decimal("0.01")
            )
            amount = (rate * line.quantity).quantize(Decimal("0.01"))
            quoted += amount
            gst += (amount * line.gst_pct / 100).quantize(Decimal("0.01"))
            items.append({"line_no": line.line_no, "rate": float(rate), "amount": float(amount)})
        total = quoted + gst
        exempt = msme and tender.emd_exempt_allowed and tender.emd_amount > 0
        user = self.users.get(next((o.key for o in VENDOR_ORGS if o.id == org_id), ""), None)
        end = tender.bid_submission_end or self.at
        start = tender.published_at or end - timedelta(days=21)
        submitted_at = None if status == "draft" else start + (end - start) * rng.uniform(0.4, 0.98)
        if submitted_at is not None and submitted_at > self.at:
            submitted_at = self.at - timedelta(hours=rng.randint(1, 48))
        turnover = round(float(tender.min_turnover_cr or 1) * rng.uniform(1.1, 4), 2)
        return Bid(
            id=demo_uuid("bid", f"{tender.reference_no}:{org_id}"),
            tender_id=tender.id,
            vendor_org_id=org_id,
            vendor_org_name=name,
            vendor_msme=msme,
            status=status,
            technical={
                "compliance": [
                    {"criterion_id": c["id"], "complies": True, "remarks": None} for c in tender.eligibility
                ],
                "experience_years": rng.randint(int(tender.min_experience_years or 3), 25),
                "turnover_cr": turnover,
                "similar_works": [
                    {
                        "title": f"Similar {tender.category or 'work'} for a state department",
                        "client": "State government",
                        "value_cr": round(float(tender.similar_work_value_cr or 1) * rng.uniform(1, 2.5), 2),
                        "year": self.at.year - rng.randint(1, 6),
                    }
                ],
                "approach": None,
            },
            financial={
                "items": items,
                "quoted_amount": float(quoted),
                "gst_amount": float(gst),
                "total_amount": float(total),
            },
            emd={
                "mode": "exempt",
                "reference": None,
                "bank": None,
                "amount": 0,
                "exemption_reason": "MSE registered under Udyam",
            }
            if exempt
            else {
                "mode": "bg" if tender.emd_amount > 0 else "declaration",
                "reference": f"BG{rng.randint(10_000_000, 99_999_999)}" if tender.emd_amount > 0 else None,
                "bank": rng.choice(BANKS) if tender.emd_amount > 0 else None,
                "amount": float(tender.emd_amount),
                "exemption_reason": None,
            },
            declarations={
                "mii_class": "class_1" if tender.mii_class_required != "none" else "none",
                "local_content_pct": round(rng.uniform(55, 95), 1) if tender.mii_class_required != "none" else None,
                "udyam_number": f"UDYAM-{tender.state_code}-{rng.randint(10, 99)}-{rng.randint(1_000_000, 9_999_999)}"
                if msme
                else None,
                "no_blacklisting": True,
                "accept_terms": True,
            },
            documents=[],
            quoted_amount=quoted,
            total_amount=total,
            is_demo=True,
            created_by=user.id if user else None,
            submitted_by=user.id if user and submitted_at else None,
            submitted_at=submitted_at,
            created_at=(submitted_at or self.at) - timedelta(days=rng.uniform(1, 5)),
            updated_at=submitted_at or self.at,
            version=1,
        )

    def bids_for(self, tender: Tender, plan: Plan) -> list[Bid]:
        rng = self.rng
        if plan.status in ("draft", "cancelled"):
            return []
        if plan.status == "published":
            if plan.sahyadri in ("draft", "submitted", "withdrawn"):
                status = plan.sahyadri
                return [
                    self._bid(
                        tender, self.sahyadri.id, self.sahyadri.name, self.sahyadri.msme, rng.uniform(0.8, 1.0), status
                    )
                ]
            return []
        bidders = self._bidders(tender, plan)
        factors = {org_id: rng.uniform(0.72, 1.08) for org_id, _, _ in bidders}
        if plan.sahyadri == "win":
            factors[self.sahyadri.id] = min(factors.values()) - 0.02
        elif plan.sahyadri in ("lose", "rank2"):
            low = min(v for k, v in factors.items() if k != self.sahyadri.id) if len(factors) > 1 else 0.9
            factors[self.sahyadri.id] = low + 0.03
        bids = [self._bid(tender, org_id, name, msme, factors[org_id], "submitted") for org_id, name, msme in bidders]
        if plan.status == "closed":
            return bids
        qcbs = tender.evaluation_method == "qcbs"
        evaluate_all = plan.status == "awarded" or plan.sahyadri in ("rank2",) or rng.random() < 0.5
        for i, bid in enumerate(bids):
            is_sahyadri = bid.vendor_org_id == self.sahyadri.id
            if not evaluate_all and i >= len(bids) // 2 and not is_sahyadri:
                continue  # still pending technical evaluation
            qualified = rng.random() > 0.12
            if is_sahyadri and plan.sahyadri:
                qualified = plan.sahyadri != "disqualified"
            bid.qualified = qualified
            bid.status = "technically_qualified" if qualified else "disqualified"
            bid.tech_score = (
                Decimal(str(round(rng.uniform(72 if qualified else 40, 96 if qualified else 68), 1)))
                if qcbs or rng.random() < 0.3
                else None
            )
            if qcbs and qualified and bid.tech_score is not None and bid.tech_score < 70:
                bid.tech_score = Decimal("72.0")
            if not qualified:
                bid.technical["compliance"][0]["complies"] = False
                bid.technical["compliance"][0]["remarks"] = "Turnover certificate not as per format."
                bid.eval_remarks = "Does not meet the financial eligibility criterion."
            else:
                bid.eval_remarks = "Meets all technical requirements."
            bid.evaluated_by = self.officer.id if tender.buyer_org_id == MH_PWD.id else None
            bid.evaluated_at = (tender.bid_submission_end or self.at) + timedelta(days=rng.uniform(2, 10))
        if not any(b.status == "technically_qualified" for b in bids):
            bids[0].status, bids[0].qualified = "technically_qualified", True
            if qcbs:
                bids[0].tech_score = Decimal("78.0")
        open_financial = (
            plan.status == "awarded"
            or plan.sahyadri == "rank2"
            or (evaluate_all and plan.sahyadri is None and rng.random() < 0.3)
        )
        if open_financial and all(b.status != "submitted" for b in bids):
            rank_bids(tender, bids)
            tender.financial_opened = True
        if plan.status == "awarded":
            winner = min((b for b in bids if b.rank is not None), key=lambda b: b.rank or 0)
            for bid in bids:
                if bid is winner:
                    bid.status = "awarded"
                elif bid.status == "technically_qualified":
                    bid.status = "not_awarded"
            tender.awarded_bid_id = winner.id
            tender.awarded_vendor_org_id = winner.vendor_org_id
            tender.awarded_vendor_org_name = winner.vendor_org_name
            tender.award_amount = winner.total_amount
            tender.awarded_at = min(
                self.at - timedelta(days=1),
                (tender.bid_submission_end or self.at) + timedelta(days=rng.uniform(15, 60)),
            )
            tender.award_remarks = (
                "Awarded to the lowest evaluated responsive bidder."
                if tender.evaluation_method != "qcbs"
                else "Awarded to the highest combined QCBS score."
            )
            tender.updated_at = tender.awarded_at
        return bids

    # ---------- extras

    def clarifications(self, tender: Tender) -> list[Clarification]:
        rng = self.rng
        if tender.status not in ("published", "closed", "under_evaluation", "awarded") or rng.random() > 0.2:
            return []
        items = []
        asked_window_end = min(self.at, tender.clarification_end or self.at)
        for n, (question, answer) in enumerate(rng.sample(QUESTIONS, k=rng.randint(1, 3))):
            asker = (
                self.sahyadri if (tender.domain_key in self.sahyadri.domains and n == 0) else rng.choice(VENDOR_ORGS)
            )
            start = tender.published_at or self.at
            asked = start + (asked_window_end - start) * rng.uniform(0.1, 0.8)
            answered = rng.random() < 0.65 or tender.status != "published"
            user = self.users.get(asker.key)
            items.append(
                Clarification(
                    id=demo_uuid("clarification", f"{tender.reference_no}:{n}"),
                    tender_id=tender.id,
                    question=question,
                    answer=answer if answered else None,
                    asked_by_user_id=user.id if user else None,
                    asked_by_org_id=asker.id,
                    asked_by_org_name=asker.name,
                    asked_at=asked,
                    answered_at=asked + timedelta(days=rng.uniform(1, 3)) if answered else None,
                    answered_by=self.officer.id if answered and tender.buyer_org_id == MH_PWD.id else None,
                    is_public=answered,
                )
            )
        return items

    def corrigendum(self, tender: Tender) -> None:
        rng = self.rng
        if tender.status not in ("published", "closed", "awarded") or rng.random() > 0.1 or tender.published_at is None:
            return
        end = tender.bid_submission_end
        assert end is not None
        old = end - timedelta(days=7)
        if old <= tender.published_at + timedelta(days=14):
            return
        tender.corrigenda.append(
            Corrigendum(
                id=demo_uuid("corrigendum", tender.reference_no),
                number=1,
                summary="Bid submission date extended by 7 days on bidders' request.",
                changes=[
                    {
                        "field": "bid_submission_end",
                        "label": "Bid submission end",
                        "old": old.isoformat(),
                        "new": end.isoformat(),
                    }
                ],
                issued_at=min(self.at, old - timedelta(days=2)),
                issued_by=tender.created_by,
                issued_by_name=tender.created_by_name,
            )
        )
        tender.version = 2

    def build(self) -> tuple[list[Tender], list[Bid], list[Clarification], list[Watch], list[SavedSearch]]:
        tenders: list[Tender] = []
        bids: list[Bid] = []
        clarifications: list[Clarification] = []
        for plan in self.plans():
            tender = self.tender(plan)
            tender_bids = self.bids_for(tender, plan)
            self.corrigendum(tender)
            tenders.append(tender)
            bids.extend(tender_bids)
            clarifications.extend(self.clarifications(tender))
        watches = self._watches(tenders)
        saved = self._saved_searches()
        return tenders, bids, clarifications, watches, saved

    def _watches(self, tenders: list[Tender]) -> list[Watch]:
        bidder = self.users["vendor:sahyadri"]
        bidder2 = self.users["vendor:deccan"]
        active = [t for t in tenders if t.status == "published"]
        mine = [t for t in active if t.state_code == "MH" and t.domain_key in self.sahyadri.domains][:8]
        it = [t for t in active if t.domain_key in ("it-software", "telecom")][:5]
        return [Watch(user_id=bidder.id, tender_id=t.id) for t in mine] + [
            Watch(user_id=bidder2.id, tender_id=t.id) for t in it
        ]

    def _saved_searches(self) -> list[SavedSearch]:
        bidder = self.users["vendor:sahyadri"]
        bidder2 = self.users["vendor:deccan"]
        return [
            SavedSearch(
                id=demo_uuid("saved", "mh-civil"),
                user_id=bidder.id,
                name="Civil works in Maharashtra above ₹1 Cr",
                filters={"states": ["MH"], "domains": ["civil-works"], "min_value": 10_000_000},
                alert_enabled=True,
                alert_frequency="instant",
            ),
            SavedSearch(
                id=demo_uuid("saved", "west-roads"),
                user_id=bidder.id,
                name="Road projects in western India",
                filters={"states": ["MH", "GJ", "GA", "DH"], "domains": ["roads-highways"]},
                alert_enabled=True,
                alert_frequency="daily",
            ),
            SavedSearch(
                id=demo_uuid("saved", "it-egov"),
                user_id=bidder2.id,
                name="IT & e-governance tenders",
                filters={"domains": ["it-software", "telecom"]},
                alert_enabled=True,
                alert_frequency="instant",
            ),
        ]


async def seed(db: Database, *, at: datetime | None = None) -> dict[str, int]:
    seeder = Seeder(at or datetime.now(UTC))
    tenders, bids, clarifications, watches, saved = seeder.build()
    async with db.sessionmaker() as session:
        for start in range(0, len(tenders), 300):
            session.add_all(tenders[start : start + 300])
            await session.flush()
        for start in range(0, len(bids), 1000):
            session.add_all(bids[start : start + 1000])
            await session.flush()
        session.add_all(clarifications)
        session.add_all(watches)
        session.add_all(saved)
        await session.commit()
    counts = {
        "tenders": len(tenders),
        "bids": len(bids),
        "clarifications": len(clarifications),
        "corrigenda": sum(len(t.corrigenda) for t in tenders),
        "watches": len(watches),
        "saved_searches": len(saved),
    }
    log.info("seeded demo data: %s", counts)
    return counts


async def seed_if_empty(db: Database) -> dict[str, int] | None:
    async with db.sessionmaker() as session:
        existing = await session.scalar(select(func.count()).select_from(Tender))
    if existing:
        return None
    return await seed(db)


async def _main(reset: bool) -> None:
    from .config import get_settings

    logging.basicConfig(level=logging.INFO)
    db = Database(get_settings().database_url)
    try:
        if reset:
            async with db.sessionmaker() as session:
                for model in (Watch, SavedSearch, Clarification, Bid, Corrigendum, BoqItem, Tender):
                    await session.execute(delete(model))
                await session.commit()
        result = await seed_if_empty(db)
        print(result or "tender table not empty; use --reset to reseed")
    finally:
        await db.dispose()


if __name__ == "__main__":
    parser = argparse.ArgumentParser(description="Seed fictional demo tenders.")
    parser.add_argument("--reset", action="store_true", help="delete existing tender data first")
    asyncio.run(_main(parser.parse_args().reset))
