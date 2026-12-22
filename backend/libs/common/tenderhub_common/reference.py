"""Static reference data: Indian states and union territories (with tile-map positions) and tender domains.

Tile positions (x, y) place each state on a 9x7 grid that roughly follows India's geography. The
frontend draws its "India tile map" from these, which avoids drawing contested borders.
"""

from __future__ import annotations

from dataclasses import dataclass


@dataclass(frozen=True, slots=True)
class State:
    code: str
    name: str
    kind: str  # state | ut
    region: str  # North | South | East | West | Central | North-East
    tile_x: int
    tile_y: int
    capital: str
    districts: tuple[str, ...]


STATES: tuple[State, ...] = (
    State(
        "AP",
        "Andhra Pradesh",
        "state",
        "South",
        2,
        5,
        "Amaravati",
        ("Visakhapatnam", "Krishna", "Guntur", "NTR", "Tirupati", "Kurnool", "Anantapur", "East Godavari"),
    ),
    State(
        "AR",
        "Arunachal Pradesh",
        "state",
        "North-East",
        8,
        1,
        "Itanagar",
        ("Papum Pare", "Tawang", "West Kameng", "East Siang", "Lohit", "Changlang"),
    ),
    State(
        "AS",
        "Assam",
        "state",
        "North-East",
        7,
        2,
        "Dispur",
        ("Kamrup Metropolitan", "Dibrugarh", "Jorhat", "Cachar", "Nagaon", "Tinsukia", "Sonitpur"),
    ),
    State(
        "BR",
        "Bihar",
        "state",
        "East",
        4,
        2,
        "Patna",
        ("Patna", "Gaya", "Muzaffarpur", "Bhagalpur", "Darbhanga", "Purnia", "Nalanda"),
    ),
    State(
        "CG",
        "Chhattisgarh",
        "state",
        "Central",
        2,
        3,
        "Raipur",
        ("Raipur", "Bilaspur", "Durg", "Korba", "Raigarh", "Bastar", "Rajnandgaon"),
    ),
    State("GA", "Goa", "state", "West", 0, 5, "Panaji", ("North Goa", "South Goa")),
    State(
        "GJ",
        "Gujarat",
        "state",
        "West",
        0,
        3,
        "Gandhinagar",
        ("Ahmedabad", "Surat", "Vadodara", "Rajkot", "Gandhinagar", "Bhavnagar", "Kutch", "Jamnagar"),
    ),
    State(
        "HR",
        "Haryana",
        "state",
        "North",
        1,
        2,
        "Chandigarh",
        ("Gurugram", "Faridabad", "Panipat", "Ambala", "Hisar", "Karnal", "Rohtak"),
    ),
    State(
        "HP",
        "Himachal Pradesh",
        "state",
        "North",
        2,
        1,
        "Shimla",
        ("Shimla", "Kangra", "Mandi", "Kullu", "Solan", "Una"),
    ),
    State(
        "JH",
        "Jharkhand",
        "state",
        "East",
        3,
        3,
        "Ranchi",
        ("Ranchi", "East Singhbhum", "Dhanbad", "Bokaro", "Hazaribagh", "Deoghar"),
    ),
    State(
        "KA",
        "Karnataka",
        "state",
        "South",
        1,
        5,
        "Bengaluru",
        ("Bengaluru Urban", "Mysuru", "Belagavi", "Dakshina Kannada", "Kalaburagi", "Dharwad", "Ballari", "Shivamogga"),
    ),
    State(
        "KL",
        "Kerala",
        "state",
        "South",
        1,
        6,
        "Thiruvananthapuram",
        ("Thiruvananthapuram", "Ernakulam", "Kozhikode", "Thrissur", "Kollam", "Kannur", "Palakkad"),
    ),
    State(
        "MP",
        "Madhya Pradesh",
        "state",
        "Central",
        1,
        3,
        "Bhopal",
        ("Bhopal", "Indore", "Jabalpur", "Gwalior", "Ujjain", "Sagar", "Rewa"),
    ),
    State(
        "MH",
        "Maharashtra",
        "state",
        "West",
        1,
        4,
        "Mumbai",
        (
            "Mumbai City",
            "Mumbai Suburban",
            "Thane",
            "Pune",
            "Nagpur",
            "Nashik",
            "Chhatrapati Sambhajinagar",
            "Kolhapur",
            "Raigad",
            "Palghar",
        ),
    ),
    State(
        "MN",
        "Manipur",
        "state",
        "North-East",
        8,
        3,
        "Imphal",
        ("Imphal West", "Imphal East", "Thoubal", "Churachandpur", "Bishnupur"),
    ),
    State(
        "ML",
        "Meghalaya",
        "state",
        "North-East",
        6,
        3,
        "Shillong",
        ("East Khasi Hills", "West Garo Hills", "Ri-Bhoi", "West Jaintia Hills", "East Garo Hills"),
    ),
    State("MZ", "Mizoram", "state", "North-East", 7, 4, "Aizawl", ("Aizawl", "Lunglei", "Champhai", "Kolasib")),
    State(
        "NL", "Nagaland", "state", "North-East", 8, 2, "Kohima", ("Kohima", "Dimapur", "Mokokchung", "Tuensang", "Mon")
    ),
    State(
        "OD",
        "Odisha",
        "state",
        "East",
        3,
        4,
        "Bhubaneswar",
        ("Khordha", "Cuttack", "Ganjam", "Sundargarh", "Puri", "Sambalpur", "Balasore"),
    ),
    State(
        "PB",
        "Punjab",
        "state",
        "North",
        1,
        1,
        "Chandigarh",
        ("Ludhiana", "Amritsar", "Jalandhar", "Patiala", "Bathinda", "SAS Nagar"),
    ),
    State(
        "RJ",
        "Rajasthan",
        "state",
        "North",
        0,
        2,
        "Jaipur",
        ("Jaipur", "Jodhpur", "Udaipur", "Kota", "Ajmer", "Bikaner", "Alwar"),
    ),
    State("SK", "Sikkim", "state", "North-East", 5, 2, "Gangtok", ("Gangtok", "Namchi", "Gyalshing", "Mangan")),
    State(
        "TN",
        "Tamil Nadu",
        "state",
        "South",
        2,
        6,
        "Chennai",
        ("Chennai", "Coimbatore", "Madurai", "Tiruchirappalli", "Salem", "Tirunelveli", "Vellore", "Kanchipuram"),
    ),
    State(
        "TG",
        "Telangana",
        "state",
        "South",
        2,
        4,
        "Hyderabad",
        ("Hyderabad", "Rangareddy", "Medchal-Malkajgiri", "Warangal", "Karimnagar", "Nizamabad", "Khammam"),
    ),
    State(
        "TR",
        "Tripura",
        "state",
        "North-East",
        6,
        4,
        "Agartala",
        ("West Tripura", "South Tripura", "Dhalai", "North Tripura", "Gomati"),
    ),
    State(
        "UP",
        "Uttar Pradesh",
        "state",
        "North",
        3,
        2,
        "Lucknow",
        (
            "Lucknow",
            "Kanpur Nagar",
            "Varanasi",
            "Prayagraj",
            "Agra",
            "Ghaziabad",
            "Gautam Buddh Nagar",
            "Gorakhpur",
            "Meerut",
        ),
    ),
    State(
        "UK",
        "Uttarakhand",
        "state",
        "North",
        3,
        1,
        "Dehradun",
        ("Dehradun", "Haridwar", "Nainital", "Udham Singh Nagar", "Pauri Garhwal", "Almora"),
    ),
    State(
        "WB",
        "West Bengal",
        "state",
        "East",
        4,
        3,
        "Kolkata",
        (
            "Kolkata",
            "North 24 Parganas",
            "South 24 Parganas",
            "Howrah",
            "Darjeeling",
            "Paschim Bardhaman",
            "Hooghly",
            "Purba Medinipur",
        ),
    ),
    State(
        "AN",
        "Andaman and Nicobar Islands",
        "ut",
        "East",
        4,
        6,
        "Sri Vijaya Puram",
        ("South Andaman", "North and Middle Andaman", "Nicobar"),
    ),
    State("CH", "Chandigarh", "ut", "North", 0, 1, "Chandigarh", ("Chandigarh",)),
    State(
        "DH",
        "Dadra and Nagar Haveli and Daman and Diu",
        "ut",
        "West",
        0,
        4,
        "Daman",
        ("Dadra and Nagar Haveli", "Daman", "Diu"),
    ),
    State(
        "DL",
        "Delhi",
        "ut",
        "North",
        2,
        2,
        "New Delhi",
        ("New Delhi", "Central Delhi", "North Delhi", "South Delhi", "East Delhi", "West Delhi"),
    ),
    State(
        "JK",
        "Jammu and Kashmir",
        "ut",
        "North",
        2,
        0,
        "Srinagar",
        ("Srinagar", "Jammu", "Anantnag", "Baramulla", "Udhampur", "Kathua"),
    ),
    State("LA", "Ladakh", "ut", "North", 3, 0, "Leh", ("Leh", "Kargil")),
    State("LD", "Lakshadweep", "ut", "South", 0, 6, "Kavaratti", ("Lakshadweep",)),
    State("PY", "Puducherry", "ut", "South", 3, 6, "Puducherry", ("Puducherry", "Karaikal", "Mahe", "Yanam")),
)
STATE_BY_CODE = {s.code: s for s in STATES}


@dataclass(frozen=True, slots=True)
class Domain:
    key: str
    name: str
    icon: str  # lucide-react icon name
    categories: tuple[str, ...]


DOMAINS: tuple[Domain, ...] = (
    Domain(
        "civil-works",
        "Civil Works & Construction",
        "building-2",
        ("Buildings", "Bridges & Flyovers", "Repair & Maintenance", "Interior Works"),
    ),
    Domain(
        "roads-highways",
        "Roads & Highways",
        "route",
        ("New Roads", "Resurfacing & Widening", "Road Safety & Signage", "Toll & ITS"),
    ),
    Domain(
        "water-sanitation",
        "Water Supply & Sanitation",
        "droplets",
        ("Pipelines", "Sewerage & STP", "Water Treatment Plants", "Borewells & Pumps"),
    ),
    Domain(
        "electrical-power",
        "Electrical & Power",
        "zap",
        ("Substations", "Distribution Lines", "Street Lighting", "Transformers & Meters"),
    ),
    Domain(
        "renewable-energy", "Renewable Energy", "sun", ("Solar Rooftop", "Solar Parks", "Wind Energy", "EV Charging")
    ),
    Domain(
        "it-software",
        "IT & Software",
        "cpu",
        ("Software Development", "Cloud & Hosting", "e-Governance Portals", "Cybersecurity", "Data Centres"),
    ),
    Domain(
        "telecom",
        "Telecom & Networking",
        "radio-tower",
        ("Optical Fibre", "Wi-Fi & LAN", "CCTV & Surveillance", "Network Equipment"),
    ),
    Domain(
        "healthcare",
        "Healthcare & Medical",
        "heart-pulse",
        ("Medical Equipment", "Medicines & Consumables", "Hospital Services", "Diagnostics"),
    ),
    Domain(
        "education",
        "Education & Training",
        "graduation-cap",
        ("School Infrastructure", "Digital Classrooms", "Training Services", "Books & Learning Material"),
    ),
    Domain(
        "transport",
        "Transport & Logistics",
        "truck",
        ("Vehicles", "Fleet Hiring", "Logistics Services", "Bus Procurement"),
    ),
    Domain(
        "railways",
        "Railways & Metro",
        "train-front",
        ("Track Works", "Signalling & Telecom", "Rolling Stock Components", "Station Works"),
    ),
    Domain(
        "defence-security",
        "Defence & Security",
        "shield",
        ("Security Services", "Surveillance Systems", "Uniforms & Gear", "Equipment"),
    ),
    Domain(
        "agriculture",
        "Agriculture & Irrigation",
        "wheat",
        ("Irrigation Canals", "Seeds & Fertilisers", "Farm Machinery", "Cold Storage"),
    ),
    Domain(
        "environment",
        "Environment & Waste",
        "leaf",
        ("Solid Waste Management", "Afforestation", "Pollution Monitoring", "Biomedical Waste"),
    ),
    Domain(
        "facility-management",
        "Facility Management",
        "spray-can",
        ("Housekeeping", "Manpower Supply", "Catering", "Annual Maintenance Contracts"),
    ),
    Domain(
        "consultancy",
        "Consultancy & Professional Services",
        "briefcase",
        ("DPR Preparation", "Project Management", "Audit & Accounts", "Legal Services"),
    ),
    Domain(
        "smart-city",
        "Smart City & Urban",
        "building",
        ("Command & Control Centres", "Smart Parking", "Urban Mobility", "Parks & Beautification"),
    ),
    Domain(
        "mining-minerals", "Mining & Minerals", "pickaxe", ("Excavation", "Mineral Transport", "Exploration & Survey")
    ),
    Domain("oil-gas", "Oil, Gas & Petroleum", "fuel", ("Pipelines", "Refinery Maintenance", "City Gas Distribution")),
    Domain(
        "housing", "Housing & Real Estate", "house", ("Affordable Housing", "Staff Quarters", "Township Development")
    ),
    Domain(
        "office-supplies",
        "Office Supplies & Printing",
        "printer",
        ("Stationery", "Printing", "Furniture", "IT Peripherals"),
    ),
    Domain(
        "tourism-culture",
        "Tourism & Culture",
        "landmark",
        ("Heritage Restoration", "Events & Exhibitions", "Tourism Infrastructure"),
    ),
)
DOMAIN_BY_KEY = {d.key: d for d in DOMAINS}
