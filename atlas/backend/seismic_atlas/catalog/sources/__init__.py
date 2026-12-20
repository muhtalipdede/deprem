"""Catalog source adapters. Each returns a DataFrame in the canonical schema."""
from .afad import fetch_afad
from .emsc import fetch_emsc
from .kandilli import fetch_kandilli
from .legacy import load_legacy_afad_csv
from .usgs import fetch_usgs, fetch_usgs_focal_mechanisms

FETCHERS = {"afad": fetch_afad, "usgs": fetch_usgs, "emsc": fetch_emsc, "kandilli": fetch_kandilli}

__all__ = ["FETCHERS", "fetch_afad", "fetch_emsc", "fetch_kandilli", "fetch_usgs",
           "fetch_usgs_focal_mechanisms", "load_legacy_afad_csv"]
