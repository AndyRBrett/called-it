"""The updater runs this suite before it scrapes, with ESPN switched off in its
own environment (update.yml: RESULTS_ESPN / TIMES_ESPN = "0"). Tests that cover
the ESPN path then failed, and a failed suite stops the update, so no card
refreshed from Dec 21 to 22, 2026. The switches are for the scrape, not for the
suite: start every run from the defaults, and let a test that is about a switch
set it itself."""
import os

for _switch in ("RESULTS_ESPN", "TIMES_ESPN"):
    os.environ.pop(_switch, None)
