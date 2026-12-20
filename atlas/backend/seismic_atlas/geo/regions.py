"""Predefined exploration regions (WGS84 bounding boxes: min_lon, min_lat, max_lon, max_lat)."""

REGIONS: dict[str, dict] = {
    "turkiye": {"bbox": (25.5, 35.5, 45.0, 42.3), "name": {"tr": "Tüm Türkiye", "en": "Entire Türkiye"}},
    "marmara": {"bbox": (26.0, 39.8, 30.6, 41.6), "name": {"tr": "Marmara", "en": "Marmara"}},
    "istanbul": {"bbox": (27.8, 40.55, 29.95, 41.35), "name": {"tr": "İstanbul", "en": "Istanbul"}},
    "naf": {"bbox": (29.0, 39.3, 41.5, 41.4), "name": {"tr": "Kuzey Anadolu Fayı", "en": "North Anatolian Fault"}},
    "eaf": {"bbox": (35.6, 36.1, 41.3, 39.3), "name": {"tr": "Doğu Anadolu Fayı", "en": "East Anatolian Fault"}},
    "kahramanmaras": {"bbox": (35.8, 36.5, 39.3, 38.7), "name": {"tr": "Kahramanmaraş", "en": "Kahramanmaraş"}},
    "van": {"bbox": (42.4, 38.0, 44.6, 39.5), "name": {"tr": "Van", "en": "Van"}},
    "aegean": {"bbox": (24.5, 36.4, 29.8, 40.4), "name": {"tr": "Ege Bölgesi", "en": "Aegean region"}},
    "izmir": {"bbox": (26.0, 37.7, 28.0, 39.1), "name": {"tr": "İzmir", "en": "İzmir"}},
    "eastern_anatolia": {"bbox": (38.5, 37.4, 45.0, 41.2), "name": {"tr": "Doğu Anadolu", "en": "Eastern Anatolia"}},
    "mediterranean": {"bbox": (27.5, 34.0, 37.0, 37.3), "name": {"tr": "Akdeniz", "en": "Mediterranean region"}},
}
