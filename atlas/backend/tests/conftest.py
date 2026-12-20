import os
import tempfile

# Isolate tests from the real data directory.
os.environ.setdefault("SEISMIC_ATLAS_DATA", tempfile.mkdtemp(prefix="seismic-atlas-test-"))
