"""Jobs straight from company career portals (Greenhouse, Lever, Ashby, Workday, SmartRecruiters, Workable, Phenom).

Each company publishes its open jobs as a free public feed - no key, no Apify, no cost. Job Hunt keeps a
list of companies (table career_boards) and reads their feeds:

- The list grows three ways: a verified starter list (SEED - every entry answered with live jobs when it
  was added), automatically from the apply links of jobs we already have (discover), and by hand
  (a recruiter pastes any careers link - add_board checks it answers before saving it).
- sync_all() reads every active board. Only US and India jobs posted in the last DAYS days are kept
  (Workday / SmartRecruiters boards list thousands). A job's scraped_at is its POSTING time, so the Jobs
  "Last 24h" filter means "posted in the last 24h" for these jobs - an old posting never looks new.
- Saved as source "Company site (<portal>)"; the job type comes from the feed when it says it.

Nothing is invented: a company name we can't read is the board's own name (title-cased), a job without a
posting date is kept only once (its first-seen time) and never refreshed to look new.
"""
import json
import logging
import re
import threading
import time
from datetime import datetime, timedelta, timezone
from typing import Callable, Dict, List, Optional
from urllib.parse import urlparse, parse_qs

import requests

logger = logging.getLogger("career_boards")

DAYS = 14                 # keep jobs posted in the last two weeks
PER_BOARD_CAP = 150       # at most this many new jobs per company per sync
TIMEOUT = 25
HEADERS = {"User-Agent": "Mozilla/5.0 (JobHunt career-board reader)", "Accept": "application/json"}
PORTAL_NAMES = {"greenhouse": "Greenhouse", "lever": "Lever", "ashby": "Ashby", "workday": "Workday",
                "smartrecruiters": "SmartRecruiters", "workable": "Workable", "phenom": "Phenom"}
PHENOM_MAX_PAGES = 60     # Phenom lists aren't sorted by date: read up to 6,000 postings, keep the recent ones

# Verified 2026-10-27: each answered its public feed with open jobs. (ats, slug, company name)
SEED = [
    ("greenhouse", "coherehealth", "Cohere Health"), ("greenhouse", "airbnb", "Airbnb"), ("greenhouse", "stripe", "Stripe"),
    ("greenhouse", "databricks", "Databricks"), ("greenhouse", "cloudflare", "Cloudflare"), ("greenhouse", "datadog", "Datadog"),
    ("greenhouse", "gitlab", "GitLab"), ("greenhouse", "robinhood", "Robinhood"), ("greenhouse", "instacart", "Instacart"),
    ("greenhouse", "dropbox", "Dropbox"), ("greenhouse", "figma", "Figma"), ("greenhouse", "twilio", "Twilio"),
    ("greenhouse", "okta", "Okta"), ("greenhouse", "elastic", "Elastic"), ("greenhouse", "mongodb", "MongoDB"),
    ("greenhouse", "pinterest", "Pinterest"), ("greenhouse", "lyft", "Lyft"), ("greenhouse", "reddit", "Reddit"),
    ("greenhouse", "discord", "Discord"), ("greenhouse", "asana", "Asana"), ("greenhouse", "affirm", "Affirm"),
    ("greenhouse", "brex", "Brex"), ("greenhouse", "chime", "Chime"), ("greenhouse", "gusto", "Gusto"),
    ("greenhouse", "samsara", "Samsara"), ("greenhouse", "toast", "Toast"), ("greenhouse", "coinbase", "Coinbase"),
    ("greenhouse", "squarespace", "Squarespace"), ("greenhouse", "purestorage", "Pure Storage"), ("greenhouse", "rubrik", "Rubrik"),
    ("greenhouse", "newrelic", "New Relic"), ("greenhouse", "anthropic", "Anthropic"), ("greenhouse", "groww", "Groww"),
    ("greenhouse", "druva", "Druva"), ("greenhouse", "hackerrank", "HackerRank"), ("greenhouse", "zscaler", "Zscaler"),
    ("greenhouse", "appian", "Appian"), ("greenhouse", "flexport", "Flexport"), ("greenhouse", "doordashusa", "DoorDash"),
    ("greenhouse", "cockroachlabs", "Cockroach Labs"),
    ("lever", "palantir", "Palantir"), ("lever", "spotify", "Spotify"), ("lever", "meesho", "Meesho"), ("lever", "cred", "CRED"),
    ("ashby", "openai", "OpenAI"), ("ashby", "ramp", "Ramp"), ("ashby", "notion", "Notion"), ("ashby", "linear", "Linear"),
    ("ashby", "perplexity", "Perplexity"), ("ashby", "cursor", "Cursor"),
    ("smartrecruiters", "BoschGroup", "Bosch"), ("smartrecruiters", "ServiceNow", "ServiceNow"), ("smartrecruiters", "Experian", "Experian"),
    ("workday", "nvidia|wd5|NVIDIAExternalCareerSite", "NVIDIA"), ("workday", "salesforce|wd12|External_Career_Site", "Salesforce"),
    ("workday", "adobe|wd5|external_experienced", "Adobe"), ("workday", "intel|wd1|External", "Intel"),
    ("workday", "capitalone|wd12|Capital_One", "Capital One"), ("workday", "mastercard|wd1|CorporateCareers", "Mastercard"),
    ("workday", "target|wd5|targetcareers", "Target"), ("workday", "workday|wd5|Workday", "Workday"), ("workday", "paypal|wd1|jobs", "PayPal"),
    ("workable", "huggingface", "Hugging Face"),
]

# Added 2026-10-29 from career_portals_us_india.csv: each one's own careers page pointed to the portal (or the portal's
# reported company name matched) and it answered with US / India jobs from the last 14 days.
SEED += [
    ("greenhouse", "abnormalsecurity", "Abnormal Security"), ("greenhouse", "airtable", "Airtable"),
    ("greenhouse", "coreweave", "CoreWeave"), ("greenhouse", "cribl", "Cribl"), ("greenhouse", "faire", "Faire"),
    ("greenhouse", "fivetran", "Fivetran"), ("greenhouse", "highradius", "HighRadius"), ("greenhouse", "glance", "InMobi"),
    ("greenhouse", "mercury", "Mercury"), ("greenhouse", "razorpaysoftwareprivatelimited", "Razorpay"),
    ("greenhouse", "scaleai", "Scale AI"), ("greenhouse", "sigmacomputing", "Sigma Computing"),
    ("greenhouse", "togetherai", "Together AI"), ("greenhouse", "vercel", "Vercel"), ("greenhouse", "zenoti", "Zenoti"),
    ("lever", "paytm", "Paytm"), ("lever", "zeta", "Zeta"), ("ashby", "Abridge", "Abridge"), ("ashby", "atlan", "Atlan"),
    ("ashby", "benchling", "Benchling"), ("ashby", "cerebras", "Cerebras"), ("ashby", "claylabs", "Clay"),
    ("ashby", "clickhouse", "ClickHouse"), ("ashby", "cognition", "Cognition"), ("ashby", "decagon", "Decagon"),
    ("ashby", "drata", "Drata"), ("ashby", "harvey", "Harvey"), ("ashby", "ironcladhq", "Ironclad"),
    ("ashby", "lambda", "Lambda"), ("ashby", "pinecone", "Pinecone"), ("ashby", "plaid", "Plaid"),
    ("ashby", "replit", "Replit"), ("ashby", "runway-ml", "Runway"), ("ashby", "sarvam", "Sarvam AI"),
    ("ashby", "Sierra", "Sierra"), ("ashby", "snowflake", "Snowflake"), ("ashby", "snyk", "Snyk"),
    ("ashby", "supabase", "Supabase"), ("ashby", "temporal", "Temporal"), ("ashby", "vanta", "Vanta"),
    ("ashby", "webflow", "Webflow"), ("ashby", "writer", "Writer"), ("ashby", "zapier", "Zapier"),
    ("smartrecruiters", "Freshworks", "Freshworks"), ("smartrecruiters", "swiggy", "Swiggy"),
    ("workday", "accenture|wd103|AccentureCareers", "Accenture"), ("workday", "att|wd1|ATTGeneral", "AT&T"),
    ("workday", "bah|wd1|BAH_Jobs", "Booz Allen Hamilton"), ("workday", "browserstack|wd3|External", "BrowserStack"),
    ("workday", "comcast|wd115|Comcast_Careers", "Comcast"),
    ("workday", "crowdstrike|wd5|crowdstrikecareers", "CrowdStrike"),
    ("workday", "fractal|wd1|Careers", "Fractal Analytics"),
    ("workday", "kellyservices|wd503|corporatecareers-kellyservices-com", "Kelly Services"),
    ("workday", "kyndryl|wd5|KyndrylEarlyCareers", "Kyndryl"),
    ("workday", "paloaltonetworks|wd5|panwexternalcareers", "Palo Alto Networks"),
    ("workday", "sprinklr|wd1|careers", "Sprinklr"),
    ("workday", "thomsonreuters|wd5|External_Career_Site", "Thomson Reuters"),
    ("workday", "uniphore|wd503|Uniphore", "Uniphore"), ("workday", "visa|wd5|Visa", "Visa"),
    ("workable", "cynet-corp", "Cynet Systems"),
]
# Phenom career sites (slug = host|site country|language|category to keep, optional), verified 2026-10-29. Staffing primes
# post their clients' contract requirements here; for big non-IT employers only the technology category is read.
SEED += [
    ("phenom", "careers.teksystems.com|us|en_us|", "TEKsystems"),
    ("phenom", "careers.astoncarter.com|us|en_us|", "Aston Carter"),
    ("phenom", "careers.actalentservices.com|us|en_us|Systems & Software", "Actalent"),
    ("phenom", "careers.nttdata.com|global|en_global|", "NTT DATA"),
    ("phenom", "careers.cisco.com|global|en_global|", "Cisco"),
    ("phenom", "jobs.cvshealth.com|us|en_us|Innovation and Technology", "CVS Health"),
    ("phenom", "talent.lowes.com|us|en_us|Technology", "Lowe's"),
]


# Big employers whose sites are mostly non-IT jobs (stores, branches, plants, nursing ...): only technology roles are kept,
# so the free database isn't filled with jobs bench sales never markets. (ats, slug) pairs; Phenom boards can instead
# name a technology category in their slug.
TECH_ONLY: set = {
    ("workday", "target|wd5|targetcareers"), ("workday", "capitalone|wd12|Capital_One"),
    ("workday", "mastercard|wd1|CorporateCareers"), ("workday", "visa|wd5|Visa"), ("workday", "att|wd1|ATTGeneral"),
    ("workday", "comcast|wd115|Comcast_Careers"), ("workday", "kellyservices|wd503|corporatecareers-kellyservices-com"),
    ("smartrecruiters", "BoschGroup"),
}
# Added 2026-12-05: each answered its free public feed with USA / India / Canada jobs from the last 14 days.
SEED += [
    # Startups (58)
    ('ashby', '1password', '1Password'),
    ('ashby', 'airbyte', 'Airbyte'),
    ('ashby', 'amplitude', 'Amplitude'),
    ('ashby', 'anyscale', 'Anyscale'),
    ('ashby', 'astronomer', 'Astronomer'),
    ('greenhouse', 'attentive', 'Attentive'),
    ('ashby', 'baseten', 'Baseten'),
    ('greenhouse', 'braze', 'Braze'),
    ('greenhouse', 'buildkite', 'Buildkite'),
    ('greenhouse', 'carta', 'Carta'),
    ('greenhouse', 'celonis', 'Celonis'),
    ('greenhouse', 'chainguard', 'Chainguard'),
    ('greenhouse', 'checkr', 'Checkr'),
    ('ashby', 'clickup', 'ClickUp'),
    ('ashby', 'cohere', 'Cohere'),
    ('greenhouse', 'collibra', 'Collibra'),
    ('greenhouse', 'cultureamp', 'Culture Amp'),
    ('greenhouse', 'dataiku', 'Dataiku'),
    ('greenhouse', 'duolingo', 'Duolingo'),
    ('ashby', 'elevenlabs', 'ElevenLabs'),
    ('greenhouse', 'fireblocks', 'Fireblocks'),
    ('ashby', 'headway', 'Headway'),
    ('ashby', 'hinge-health', 'Hinge Health'),
    ('lever', 'includedhealth', 'Included Health'),
    ('greenhouse', 'justworks', 'Justworks'),
    ('greenhouse', 'klaviyo', 'Klaviyo'),
    ('greenhouse', 'komodohealth', 'Komodo Health'),
    ('ashby', 'langchain', 'LangChain'),
    ('greenhouse', 'lattice', 'Lattice'),
    ('greenhouse', 'launchdarkly', 'LaunchDarkly'),
    ('ashby', 'llamaindex', 'LlamaIndex'),
    ('lever', 'lyrahealth', 'Lyra Health'),
    ('greenhouse', 'mixpanel', 'Mixpanel'),
    ('ashby', 'modal', 'Modal'),
    ('greenhouse', 'motional', 'Motional'),
    ('ashby', 'n8n', 'n8n'),
    ('greenhouse', 'nuro', 'Nuro'),
    ('greenhouse', 'omadahealth', 'Omada Health'),
    ('ashby', 'opensea', 'OpenSea'),
    ('ashby', 'persona', 'Persona'),
    ('ashby', 'posthog', 'PostHog'),
    ('ashby', 'redpanda-data', 'Redpanda Data'),
    ('ashby', 'render', 'Render'),
    ('greenhouse', 'ripple', 'Ripple'),
    ('lever', 'ro', 'Ro'),
    ('greenhouse', 'rocketlab', 'Rocket Lab'),
    ('ashby', 'saronic', 'Saronic'),
    ('ashby', 'secureframe', 'Secureframe'),
    ('ashby', 'semgrep', 'Semgrep'),
    ('ashby', 'sentry', 'Sentry'),
    ('ashby', 'skydio', 'Skydio'),
    ('greenhouse', 'snorkelai', 'Snorkel AI'),
    ('greenhouse', 'spacex', 'SpaceX'),
    ('greenhouse', 'tailscale', 'Tailscale'),
    ('greenhouse', 'tines', 'Tines'),
    ('ashby', 'uipath', 'UiPath'),
    ('ashby', 'warp', 'Warp'),
    ('greenhouse', 'zocdoc', 'Zocdoc'),
    # Mid-size companies (30)
    ('ashby', 'benevity', 'Benevity'),
    ('greenhouse', 'carvana', 'Carvana'),
    ('greenhouse', 'epicgames', 'Epic Games'),
    ('greenhouse', 'godaddy', 'GoDaddy'),
    ('lever', 'gopuff', 'Gopuff'),
    ('lever', 'hevodata', 'Hevo Data'),
    ('ashby', 'inovalon', 'Inovalon'),
    ('ashby', 'jobber', 'Jobber'),
    ('lever', 'matchgroup', 'Match Group'),
    ('greenhouse', 'gomotive', 'Motive'),
    ('ashby', 'nerdwallet', 'NerdWallet'),
    ('greenhouse', 'nextdoor', 'Nextdoor'),
    ('greenhouse', 'pagerduty', 'PagerDuty'),
    ('greenhouse', 'peloton', 'Peloton'),
    ('greenhouse', 'project44', 'project44'),
    ('greenhouse', 'riotgames', 'Riot Games'),
    ('greenhouse', 'roblox', 'Roblox'),
    ('greenhouse', 'smartsheet', 'Smartsheet'),
    ('greenhouse', 'sofi', 'SoFi'),
    ('greenhouse', 'solarwinds', 'SolarWinds'),
    ('greenhouse', 'sproutsocial', 'Sprout Social'),
    ('greenhouse', 'stitchfix', 'Stitch Fix'),
    ('greenhouse', 'sumologic', 'Sumo Logic'),
    ('ashby', 'tekion', 'Tekion'),
    ('greenhouse', 'twitch', 'Twitch'),
    ('greenhouse', 'upstart', 'Upstart'),
    ('lever', 'veeva', 'Veeva'),
    ('ashby', 'wealthsimple', 'Wealthsimple'),
    ('greenhouse', 'yext', 'Yext'),
    ('greenhouse', 'zoominfo', 'ZoomInfo'),
    # Big companies and direct clients (technology roles only where marked) (77)
    ('workday', '3m|wd1|Search', '3M'),
    ('smartrecruiters', 'abbvie', 'AbbVie'),
    ('workday', 'allstate|wd5|allstate_careers', 'Allstate'),
    ('workday', 'ally|wd1|Ally', 'Ally'),
    ('workday', 'ameriprise|wd5|Ameriprise', 'Ameriprise'),
    ('workday', 'analogdevices|wd1|External', 'Analog Devices'),
    ('workday', 'astrazeneca|wd3|Careers', 'AstraZeneca'),
    ('phenom', 'jobs.bell.ca|ca|en_ca|', 'Bell Canada'),
    ('workday', 'blackrock|wd1|BlackRock_Professional', 'BlackRock'),
    ('greenhouse', 'block', 'Block'),
    ('workday', 'bmo|wd3|External', 'BMO'),
    ('workday', 'boeing|wd1|EXTERNAL_CAREERS', 'Boeing'),
    ('workday', 'bristolmyerssquibb|wd5|BMS', 'Bristol Myers Squibb'),
    ('workday', 'broadcom|wd1|External_Career', 'Broadcom'),
    ('workday', 'broadridge|wd5|Careers', 'Broadridge'),
    ('workday', 'caci|wd1|External', 'CACI'),
    ('workday', 'cardinalhealth|wd1|EXT', 'Cardinal Health'),
    ('workday', 'cat|wd5|CaterpillarCareers', 'Caterpillar'),
    ('workday', 'centene|wd5|Centene_External', 'Centene'),
    ('workday', 'cibc|wd3|search', 'CIBC'),
    ('workday', 'ciena|wd5|Careers', 'Ciena'),
    ('workday', 'cigna|wd5|cignacareers', 'Cigna'),
    ('workday', 'coke|wd1|coca-cola-careers', 'Coca-Cola'),
    ('smartrecruiters', 'continental', 'Continental'),
    ('workday', 'disney|wd5|disneycareer', 'Disney'),
    ('workday', 'elevancehealth|wd1|ANT', 'Elevance Health'),
    ('workday', 'equinix|wd1|External', 'Equinix'),
    ('workday', 'ffive|wd5|f5jobs', 'F5'),
    ('workday', 'fmr|wd1|FidelityCareers', 'Fidelity'),
    ('workday', 'fifththird|wd5|53careers', 'Fifth Third'),
    ('workday', 'fiserv|wd5|EXT', 'Fiserv'),
    ('workday', 'gdit|wd5|External_Career_Site', 'GDIT'),
    ('workday', 'geico|wd1|External', 'GEICO'),
    ('workday', 'generalmotors|wd5|Careers_GM', 'GM'),
    ('workday', 'gsk|wd5|GSKCareers', 'GSK'),
    ('workday', 'highmarkhealth|wd1|highmark', 'Highmark'),
    ('workday', 'homedepot|wd5|CareerDepot', 'Home Depot'),
    ('workday', 'hp|wd5|ExternalCareerSite', 'HP'),
    ('workday', 'hpe|wd5|Jobsathpe', 'HPE'),
    ('workday', 'humana|wd5|Humana_External_Career_Site', 'Humana'),
    ('workday', 'huntington|wd12|HNBcareers', 'Huntington'),
    ('workday', 'jj|wd5|JJ', 'Johnson & Johnson'),
    ('workday', 'keybank|wd5|External_Career_Site', 'KeyBank'),
    ('workday', 'kla|wd1|Search', 'KLA'),
    ('workday', 'leidos|wd5|External', 'Leidos'),
    ('workday', 'mtb|wd5|MTB', 'M&T Bank'),
    ('workday', 'manulife|wd3|MFCJH_Jobs', 'Manulife'),
    ('workday', 'marvell|wd1|MarvellCareers', 'Marvell'),
    ('workday', 'mckesson|wd3|External_Careers', 'McKesson'),
    ('workday', 'medtronic|wd1|MedtronicCareers', 'Medtronic'),
    ('workday', 'msd|wd5|SearchJobs', 'Merck'),
    ('workday', 'micron|wd1|External', 'Micron'),
    ('workday', 'ms|wd5|External', 'Morgan Stanley'),
    ('workday', 'motorolasolutions|wd5|Careers', 'Motorola Solutions'),
    ('workday', 'nike|wd1|nke', 'Nike'),
    ('workday', 'ntrs|wd1|northerntrust', 'Northern Trust'),
    ('workday', 'ngc|wd1|Northrop_Grumman_External_Site', 'Northrop Grumman'),
    ('workday', 'novartis|wd3|Novartis_Careers', 'Novartis'),
    ('workday', 'pfizer|wd1|PfizerCareers', 'Pfizer'),
    ('phenom', 'www.careers.philips.com|in|en_in|', 'Philips'),
    ('workday', 'pnc|wd5|External', 'PNC'),
    ('workday', 'pru|wd5|Careers', 'Prudential'),
    ('workday', 'redhat|wd5|jobs', 'Red Hat'),
    ('workday', 'regions|wd5|Regions_Careers', 'Regions'),
    ('workday', 'sanofi|wd3|SanofiCareers', 'Sanofi'),
    ('workday', 'statestreet|wd1|Global', 'State Street'),
    ('workday', 'sunlife|wd3|Experienced-Jobs', 'Sun Life'),
    ('workday', 'synchronyfinancial|wd5|careers', 'Synchrony'),
    ('workday', 'tmobile|wd1|External', 'T-Mobile'),
    ('workday', 'td|wd3|TD_Bank_Careers', 'TD Bank'),
    ('workday', 'travelers|wd5|External', 'Travelers'),
    ('workday', 'truist|wd1|Careers', 'Truist'),
    ('workday', 'usbank|wd1|US_Bank_Careers', 'U.S. Bank'),
    ('phenom', 'www.jobs-ups.com|imea|en_imea|', 'UPS'),
    ('workday', 'verizon|wd12|verizon-careers', 'Verizon'),
    ('workday', 'wf|wd1|WellsFargoJobs', 'Wells Fargo'),
    ('workday', 'zoom|wd5|Zoom', 'Zoom'),
    # Vendor layers: implementation partners, IT services, staffing (11)
    ('workday', 'dxctechnology|wd1|DXCJobs', 'DXC'),
    ('smartrecruiters', 'endava', 'Endava'),
    ('greenhouse', 'ensono', 'Ensono'),
    ('workday', 'guidehouse|wd1|External', 'Guidehouse'),
    ('workday', 'hitachi|wd1|hitachi', 'Hitachi Vantara'),
    ('workday', 'icf|wd5|ICFExternal_Career_Site', 'ICF'),
    ('workday', 'kbr|wd5|KBR_Careers', 'KBR'),
    ('greenhouse', 'sigmoid', 'Sigmoid'),
    ('smartrecruiters', 'sutherland', 'Sutherland'),
    ('greenhouse', 'trace3', 'Trace3'),
    ('workday', 'unisys|wd5|External', 'Unisys'),
]
TECH_ONLY |= {
    ('lever', 'lyrahealth'),
    ('greenhouse', 'spacex'),
    ('greenhouse', 'carvana'),
    ('workday', '3m|wd1|Search'),
    ('smartrecruiters', 'abbvie'),
    ('workday', 'allstate|wd5|allstate_careers'),
    ('workday', 'ally|wd1|Ally'),
    ('workday', 'ameriprise|wd5|Ameriprise'),
    ('workday', 'astrazeneca|wd3|Careers'),
    ('phenom', 'jobs.bell.ca|ca|en_ca|'),
    ('workday', 'blackrock|wd1|BlackRock_Professional'),
    ('workday', 'bmo|wd3|External'),
    ('workday', 'bristolmyerssquibb|wd5|BMS'),
    ('workday', 'broadridge|wd5|Careers'),
    ('workday', 'cardinalhealth|wd1|EXT'),
    ('workday', 'cat|wd5|CaterpillarCareers'),
    ('workday', 'centene|wd5|Centene_External'),
    ('workday', 'cibc|wd3|search'),
    ('workday', 'cigna|wd5|cignacareers'),
    ('workday', 'coke|wd1|coca-cola-careers'),
    ('smartrecruiters', 'continental'),
    ('workday', 'disney|wd5|disneycareer'),
    ('workday', 'elevancehealth|wd1|ANT'),
    ('workday', 'fmr|wd1|FidelityCareers'),
    ('workday', 'fifththird|wd5|53careers'),
    ('workday', 'fiserv|wd5|EXT'),
    ('workday', 'geico|wd1|External'),
    ('workday', 'generalmotors|wd5|Careers_GM'),
    ('workday', 'gsk|wd5|GSKCareers'),
    ('workday', 'highmarkhealth|wd1|highmark'),
    ('workday', 'homedepot|wd5|CareerDepot'),
    ('workday', 'humana|wd5|Humana_External_Career_Site'),
    ('workday', 'huntington|wd12|HNBcareers'),
    ('workday', 'jj|wd5|JJ'),
    ('workday', 'keybank|wd5|External_Career_Site'),
    ('workday', 'mtb|wd5|MTB'),
    ('workday', 'manulife|wd3|MFCJH_Jobs'),
    ('workday', 'mckesson|wd3|External_Careers'),
    ('workday', 'medtronic|wd1|MedtronicCareers'),
    ('workday', 'msd|wd5|SearchJobs'),
    ('workday', 'ms|wd5|External'),
    ('workday', 'nike|wd1|nke'),
    ('workday', 'ntrs|wd1|northerntrust'),
    ('workday', 'novartis|wd3|Novartis_Careers'),
    ('workday', 'pfizer|wd1|PfizerCareers'),
    ('phenom', 'www.careers.philips.com|in|en_in|'),
    ('workday', 'pnc|wd5|External'),
    ('workday', 'pru|wd5|Careers'),
    ('workday', 'regions|wd5|Regions_Careers'),
    ('workday', 'sanofi|wd3|SanofiCareers'),
    ('workday', 'statestreet|wd1|Global'),
    ('workday', 'sunlife|wd3|Experienced-Jobs'),
    ('workday', 'synchronyfinancial|wd5|careers'),
    ('workday', 'tmobile|wd1|External'),
    ('workday', 'td|wd3|TD_Bank_Careers'),
    ('workday', 'travelers|wd5|External'),
    ('workday', 'truist|wd1|Careers'),
    ('workday', 'usbank|wd1|US_Bank_Careers'),
    ('workday', 'verizon|wd12|verizon-careers'),
    ('workday', 'wf|wd1|WellsFargoJobs'),
    ('workday', 'kbr|wd5|KBR_Careers'),
    ('smartrecruiters', 'sutherland'),
}
# Added 2026-12-05 (round 2, Canada): each answered its free public feed with jobs from the last 14 days.
SEED += [
    ('ashby', 'absorblms', 'Absorb LMS'),
    ('phenom', 'jobs.bmo.com|ca|en_ca|', 'BMO (careers site)'),
    ('lever', 'achievers', 'Achievers'),
    ('phenom', 'careers.aircanada.com|ca|en_ca|', 'Air Canada'),
    ('workable', 'borrowell', 'Borrowell'),
    ('greenhouse', 'cognite', 'Cognite'),
    ('lever', 'eqbank', 'EQ Bank'),
    ('lever', 'fullscript', 'Fullscript'),
    ('ashby', 'klue', 'Klue'),
    ('ashby', 'koho', 'Koho'),
    ('greenhouse', 'later', 'Later'),
    ('lever', 'magnetforensics', 'Magnet Forensics'),
    ('workable', 'nuvei', 'Nuvei'),
    ('phenom', 'careers.opentext.com|us|en_us|', 'OpenText'),
    ('lever', 'policyme', 'PolicyMe'),
    ('ashby', 'rewind', 'Rewind'),
    ('greenhouse', 'tenstorrent', 'Tenstorrent'),
    ('greenhouse', 'unbounce', 'Unbounce'),
    ('ashby', 'visier', 'Visier'),
    ('lever', 'waabi', 'Waabi'),
]
TECH_ONLY |= {('phenom', 'careers.aircanada.com|ca|en_ca|'), ('phenom', 'jobs.bmo.com|ca|en_ca|')}
TECH_TITLE_RE = (r"\b(software|developers?|engineer(?:s|ing)?|devops|devsecops|sre|site reliability|cloud|data|database|dba|"
                 r"analytics|machine learning|ml|ai|artificial intelligence|cyber|security|network|infrastructure|systems?|it|"
                 r"information technology|technology|architect|programmer|qa|quality assurance|test(?:ing|er)?|automation|"
                 r"salesforce|sap|oracle|servicenow|workday|java|python|\.net|c#|scrum|agile|product (?:manager|owner)|"
                 r"business (?:analyst|systems)|erp|crm|platform|full[- ]?stack|front[- ]?end|back[- ]?end|mobile|ios|android|"
                 r"ux|ui|web|applications?|tableau|power bi|etl|bi|mainframe|cobol|linux|unix|windows|azure|aws|gcp|"
                 r"kubernetes|identity|iam|soc|helpdesk|help desk|service desk|desktop support)\b")
_TECH_TITLE = re.compile(TECH_TITLE_RE, re.I)


def is_tech_title(title: str) -> bool:
    return bool(_TECH_TITLE.search(title or ""))


# ------------------------------------------------------------------ http (replaceable in tests)
def _http_json(url: str, body: Optional[dict] = None):
    if body is None:
        r = requests.get(url, headers=HEADERS, timeout=TIMEOUT)
    else:
        r = requests.post(url, headers={**HEADERS, "Content-Type": "application/json"}, data=json.dumps(body), timeout=TIMEOUT)
    r.raise_for_status()
    return r.json()


http_json: Callable = _http_json


def _http_text(url: str):
    """(final url after redirects, page html) - used to recognise a Phenom careers site."""
    r = requests.get(url, headers={**HEADERS, "Accept": "text/html"}, timeout=TIMEOUT)
    r.raise_for_status()
    return r.url, r.text


http_text: Callable = _http_text

# Workday answers "429 Too Many Requests" when it is asked quickly (about 22 of its 23 companies failed each run), so
# its requests go one at a time with a short gap, and a 429 waits (Retry-After when given) and tries again.
WORKDAY_GAP_S = 1.0                   # one Workday request a second at most
WORKDAY_RETRY_WAITS = (5, 15)         # seconds before the 2nd and 3rd try after a 429
WORKDAY_MAX_RETRY_AFTER = 30
sleep: Callable = time.sleep          # replaceable in tests
_wd_lock = threading.Lock()
_wd_last = [0.0]


def _status(ex) -> Optional[int]:
    return getattr(getattr(ex, "response", None), "status_code", None)


def _retry_after(ex) -> Optional[float]:
    try:
        return min(float(ex.response.headers.get("Retry-After")), WORKDAY_MAX_RETRY_AFTER)
    except (AttributeError, TypeError, ValueError):
        return None


def workday_json(url: str, body: Optional[dict] = None):
    """http_json for Workday: spaced out across threads, and patient with 429 Too Many Requests."""
    for attempt in range(len(WORKDAY_RETRY_WAITS) + 1):
        with _wd_lock:
            wait_s = _wd_last[0] + WORKDAY_GAP_S - time.monotonic()
            if wait_s > 0:
                sleep(wait_s)
            _wd_last[0] = time.monotonic()
        try:
            return http_json(url) if body is None else http_json(url, body)
        except Exception as ex:
            if _status(ex) != 429 or attempt == len(WORKDAY_RETRY_WAITS):
                raise
            sleep(_retry_after(ex) or WORKDAY_RETRY_WAITS[attempt])


def _parallel(urls: List[str], parse: Callable, workers: int = 3, get: Optional[Callable] = None) -> list:
    """GET each url - or POST, for a (url, body) pair - a few at a time with one retry, and keep only parse(answer):
    the small piece we need, so a board's hundreds of full posting documents are never held in memory together.
    None where one still failed."""
    from concurrent.futures import ThreadPoolExecutor
    get = get or http_json

    def one(u):
        url, body = u if isinstance(u, tuple) else (u, None)
        for attempt in (1, 2):
            try:
                return parse(get(url) if body is None else get(url, body))
            except Exception as ex:
                if attempt == 2:
                    logger.info(f"Career board detail skipped ({url[:80]}): {ex}")
                    return None
                time.sleep(1.5)
    if not urls:
        return []
    with ThreadPoolExecutor(min(workers, len(urls))) as pool:
        return list(pool.map(one, urls))


def _text(html: str) -> str:
    import job_description_fetch
    return job_description_fetch.html_to_text(html or "")


# ------------------------------------------------------------------ which portal a link belongs to
def parse_board_url(url: str) -> Optional[Dict]:
    """{'ats', 'slug', 'careers_url'} for a careers / job link on a supported portal, else None."""
    url = (url or "").strip()
    if not re.match(r"^https?://", url):
        url = "https://" + url
    try:
        u = urlparse(url)
    except ValueError:
        return None
    host = (u.hostname or "").lower()
    parts = [p for p in u.path.split("/") if p]
    if re.fullmatch(r"(job-)?boards(\.eu)?\.greenhouse\.io", host):
        slug = (parse_qs(u.query).get("for") or [None])[0] if parts[:1] == ["embed"] else (parts[0] if parts else None)
        if slug and re.fullmatch(r"[A-Za-z0-9_-]+", slug):
            return {"ats": "greenhouse", "slug": slug.lower(), "careers_url": f"https://job-boards.greenhouse.io/{slug.lower()}"}
    if re.fullmatch(r"jobs(\.eu)?\.lever\.co", host) and parts and re.fullmatch(r"[A-Za-z0-9_.-]+", parts[0]):
        return {"ats": "lever", "slug": parts[0].lower(), "careers_url": f"https://jobs.lever.co/{parts[0].lower()}"}
    if host == "jobs.ashbyhq.com" and parts and re.fullmatch(r"[A-Za-z0-9_.%-]+", parts[0]):
        return {"ats": "ashby", "slug": parts[0], "careers_url": f"https://jobs.ashbyhq.com/{parts[0]}"}
    m = re.fullmatch(r"([a-z0-9-]+)\.(wd\d+)\.myworkdayjobs\.com", host)
    if m and parts:
        site_parts = [p for p in parts if not re.fullmatch(r"[a-z]{2}-[A-Z]{2}", p)]
        if site_parts and re.fullmatch(r"[A-Za-z0-9_-]+", site_parts[0]):
            slug = f"{m.group(1)}|{m.group(2)}|{site_parts[0]}"
            return {"ats": "workday", "slug": slug, "careers_url": f"https://{host}/{site_parts[0]}"}
    if host in ("jobs.smartrecruiters.com", "careers.smartrecruiters.com") and parts and re.fullmatch(r"[A-Za-z0-9_-]+", parts[0]):
        return {"ats": "smartrecruiters", "slug": parts[0], "careers_url": f"https://jobs.smartrecruiters.com/{parts[0]}"}
    if host == "apply.workable.com" and parts and parts[0] not in ("api", "j") and re.fullmatch(r"[A-Za-z0-9_-]+", parts[0]):
        return {"ats": "workable", "slug": parts[0].lower(), "careers_url": f"https://apply.workable.com/{parts[0].lower()}/"}
    return None


_LINK_RE = re.compile(r"https?://(?:(?:job-)?boards(?:\.eu)?\.greenhouse\.io|jobs(?:\.eu)?\.lever\.co|jobs\.ashbyhq\.com|"
                      r"[a-z0-9-]+\.wd\d+\.myworkdayjobs\.com|(?:jobs|careers)\.smartrecruiters\.com|apply\.workable\.com)/[^\s\"'<>)]+", re.I)


def find_board_links(text: str) -> List[Dict]:
    out, seen = [], set()
    for m in _LINK_RE.finditer(text or ""):
        b = parse_board_url(m.group(0))
        if b and (b["ats"], b["slug"]) not in seen:
            seen.add((b["ats"], b["slug"]))
            out.append(b)
    return out


# ------------------------------------------------------------------ where a job is
_US_STATES = ("AL AK AZ AR CA CO CT DE FL GA HI ID IL IN IA KS KY LA ME MD MA MI MN MS MO MT NE NV NH NJ NM NY NC ND OH OK OR PA RI "
              "SC SD TN TX UT VT VA WA WV WI WY DC").split()
_US_WORDS = re.compile(r"\b(united states|u\.s\.a?\.?|usa|us-remote|remote[\s,-]*us|us[\s,-]*remote|alabama|alaska|arizona|arkansas|california|colorado|"
                       r"connecticut|delaware|florida|georgia|hawaii|idaho|illinois|indiana|iowa|kansas|kentucky|louisiana|maine|maryland|"
                       r"massachusetts|michigan|minnesota|mississippi|missouri|montana|nebraska|nevada|new hampshire|new jersey|new mexico|"
                       r"new york|north carolina|north dakota|ohio|oklahoma|oregon|pennsylvania|rhode island|south carolina|south dakota|"
                       r"tennessee|texas|utah|vermont|virginia|washington|west virginia|wisconsin|wyoming|san francisco|seattle|austin|boston|"
                       r"chicago|los angeles|denver|atlanta|dallas|houston|palo alto|mountain view|sunnyvale|san jose|santa clara|san mateo|"
                       r"bay area|nyc|brooklyn|miami|phoenix|portland|salt lake|raleigh|charlotte|pittsburgh|philadelphia|minneapolis|"
                       r"san diego|irvine|plano|reston|mclean|arlington|richmond|tempe|nashville|detroit|columbus|indianapolis)\b", re.I)
_IN_WORDS = re.compile(r"\b(india|bengaluru|bangalore|hyderabad|pune|mumbai|gurgaon|gurugram|noida|chennai|delhi|new delhi|kolkata|"
                       r"ahmedabad|kochi|coimbatore|jaipur|chandigarh|indore|trivandrum|thiruvananthapuram|mysore|vadodara|nagpur|"
                       r"bhubaneswar|visakhapatnam|telangana|karnataka|maharashtra|tamil nadu|haryana|uttar pradesh|kerala)\b", re.I)
_CA_WORDS = re.compile(r"\b(canada|toronto|vancouver|montreal|montréal|ottawa|calgary|edmonton|mississauga|brampton|markham|"
                       r"waterloo|kitchener|winnipeg|halifax|quebec city|victoria, bc|burnaby|surrey, bc|oakville|london, on|"
                       r"ontario|british columbia|alberta|quebec|québec|manitoba|nova scotia|saskatchewan|new brunswick)\b", re.I)
_CA_PROV_ABBR = re.compile(r",\s*(ON|BC|QC|AB|MB|NS|NB|NL|PE|SK)\b")
_US_STATE_ABBR = re.compile(r",\s*(" + "|".join(_US_STATES) + r")\b")


def country_of(location: str, code: str = "") -> Optional[str]:
    """'United States' / 'India' / 'Canada' / None (another country, or nothing says where)."""
    c = (code or "").strip().upper()
    if c in ("US", "USA"):
        return "United States"
    if c in ("IN", "IND"):
        return "India"
    if c in ("CA", "CAN"):
        return "Canada"
    loc = location or ""
    ca = _CA_WORDS.search(loc) or _CA_PROV_ABBR.search(loc)
    if ca and not (_US_STATE_ABBR.search(loc) or _IN_WORDS.search(loc)):
        return "Canada"
    us = _US_WORDS.search(loc) or _US_STATE_ABBR.search(loc)
    ind = _IN_WORDS.search(loc)
    if us and ind:
        return "United States" if us.start() < ind.start() else "India"
    if us:
        return "United States"
    if ind:
        return "India"
    return None


# ------------------------------------------------------------------ reading one board
def _iso(s) -> Optional[datetime]:
    if not s:
        return None
    if isinstance(s, (int, float)):
        return datetime.fromtimestamp(s / 1000 if s > 1e11 else s, tz=timezone.utc)
    try:
        d = datetime.fromisoformat(str(s).replace("Z", "+00:00"))
        return d if d.tzinfo else d.replace(tzinfo=timezone.utc)
    except ValueError:
        return None


def _workday_posted(text: str, now: datetime) -> Optional[datetime]:
    t = (text or "").lower()
    if "today" in t:
        return now
    if "yesterday" in t:
        return now - timedelta(days=1)
    m = re.search(r"(\d+)\+?\s*days?", t)
    return now - timedelta(days=int(m.group(1))) if m else None


def fetch_board(ats: str, slug: str, company: str = "", days: int = DAYS, now: Optional[datetime] = None) -> List[Dict]:
    """The board's US / India jobs posted in the last `days` days, newest first, each:
    {title, company, location, country, url, posted (datetime|None), job_type, description}."""
    now = now or datetime.now(timezone.utc)
    cutoff = now - timedelta(days=days)
    company = company or slug.split("|")[0].replace("-", " ").title()
    jobs: List[Dict] = []

    tech_only = (ats, slug) in TECH_ONLY

    def wanted(title):
        """Tech-only boards skip non-IT titles already in the list, before any job details are fetched."""
        return not tech_only or is_tech_title(title)

    def keep(title, location, url, posted, job_type, description, code=""):
        country = country_of(location, code)
        if not title or not url or not country:
            return
        if tech_only and not is_tech_title(title):
            return
        if posted is not None and posted < cutoff:
            return
        jobs.append({"title": title.strip()[:200], "company": company, "location": (location or "").strip()[:200], "country": country,
                     "url": url, "posted": posted, "job_type": job_type or "", "description": (description or "").strip()})

    if ats == "greenhouse":
        # the list without descriptions (a big board's ?content=true answer is 30-70 MB in memory), then the
        # description of only the recent US / India jobs we keep
        import html as html_lib
        d = http_json(f"https://boards-api.greenhouse.io/v1/boards/{slug}/jobs")
        picked = []
        for j in d.get("jobs", []):
            loc, posted = (j.get("location") or {}).get("name"), _iso(j.get("first_published") or j.get("updated_at"))
            if j.get("id") and country_of(loc) and not (posted and posted < cutoff) and wanted(j.get("title")):
                picked.append(({"id": j["id"], "title": j.get("title"), "location": loc, "url": j.get("absolute_url")}, posted))
        del d
        picked.sort(key=lambda x: x[1] or now, reverse=True)
        picked = picked[:PER_BOARD_CAP]
        bodies = _parallel([f"https://boards-api.greenhouse.io/v1/boards/{slug}/jobs/{j['id']}" for j, _ in picked],
                           lambda det: _text(html_lib.unescape(det.get("content") or ""))[:20000])
        for (j, posted), body in zip(picked, bodies):
            if body is not None:
                keep(j["title"], j["location"], j["url"], posted, "", body)
    elif ats == "lever":
        d = http_json(f"https://api.lever.co/v0/postings/{slug}?mode=json")
        for j in d if isinstance(d, list) else []:
            cat = j.get("categories") or {}
            locs = "; ".join(dict.fromkeys(x for x in [cat.get("location") or ""] + (cat.get("allLocations") or []) if x))
            body = "\n".join([j.get("descriptionPlain") or ""] + [f"{l.get('text')}\n{_text(l.get('content'))}" for l in (j.get("lists") or [])]
                             + [j.get("additionalPlain") or ""])
            keep(j.get("text"), locs, j.get("hostedUrl"), _iso(j.get("createdAt")), cat.get("commitment") or "", body, j.get("country") or "")
    elif ats == "ashby":
        d = http_json(f"https://api.ashbyhq.com/posting-api/job-board/{slug}")
        for j in d.get("jobs", []):
            if j.get("isListed") is False:
                continue
            addr = ((j.get("address") or {}).get("postalAddress") or {})
            locs = "; ".join(x for x in [j.get("location") or ""] + [s.get("location") or "" for s in (j.get("secondaryLocations") or [])]
                             + [addr.get("addressCountry") or ""] if x)
            keep(j.get("title"), locs, j.get("jobUrl"), _iso(j.get("publishedAt")), j.get("employmentType") or "",
                 j.get("descriptionPlain") or _text(j.get("descriptionHtml")))
    elif ats == "smartrecruiters":
        picked, offset = [], 0
        while offset < 1000 and len(picked) < PER_BOARD_CAP:
            d = http_json(f"https://api.smartrecruiters.com/v1/companies/{slug}/postings?limit=100&offset={offset}")
            page = d.get("content", [])
            for j in page:
                code = ((j.get("location") or {}).get("country") or "").upper()
                posted = _iso(j.get("releasedDate"))
                if code in ("US", "IN", "CA") and not (posted and posted < cutoff) and wanted(j.get("name")):
                    picked.append((j, posted, code))
            offset += 100
            if len(page) < 100:
                break
        picked = [(j, posted, code) for j, posted, code in picked[:PER_BOARD_CAP]]

        def sr_body(det):
            secs = ((det.get("jobAd") or {}).get("sections") or {})
            return "\n".join(f"{(s or {}).get('title') or ''}\n{_text((s or {}).get('text'))}" for s in secs.values())[:20000]
        bodies = _parallel([f"https://api.smartrecruiters.com/v1/companies/{slug}/postings/{j.get('id')}" for j, _, _ in picked], sr_body)
        for (j, posted, code), body in zip(picked, bodies):
            if body is None:
                continue
            loc = j.get("location") or {}
            keep(j.get("name"), ", ".join(x for x in (loc.get("city"), loc.get("region"), loc.get("country")) if x),
                 f"https://jobs.smartrecruiters.com/{slug}/{j.get('id')}", posted, ((j.get("typeOfEmployment") or {}).get("label") or ""),
                 body, code)
    elif ats == "workday":
        tenant, wd, site = slug.split("|")
        base = f"https://{tenant}.{wd}.myworkdayjobs.com"
        picked, offset, stale_pages = [], 0, 0
        while offset < 600 and len(picked) < PER_BOARD_CAP * 2:
            d = workday_json(f"{base}/wday/cxs/{tenant}/{site}/jobs", {"appliedFacets": {}, "limit": 20, "offset": offset, "searchText": ""})
            page = d.get("jobPostings", [])
            fresh = 0
            for j in page:
                posted = _workday_posted(j.get("postedOn"), now)
                if posted is not None and posted < cutoff:
                    continue
                fresh += 1
                if not wanted(j.get("title")):
                    continue
                lt = j.get("locationsText") or ""
                # a single named place outside the US / India: its details are never fetched
                if lt and not re.search(r"\d+\s+locations", lt, re.I) and country_of(lt) is None:
                    continue
                picked.append(({"title": j.get("title"), "externalPath": j.get("externalPath"), "locationsText": lt}, posted))
            stale_pages = stale_pages + 1 if not fresh else 0
            offset += 20
            if len(page) < 20 or stale_pages >= 3:
                break

        def wd_info(det):
            info = det.get("jobPostingInfo") or {}
            code = ((info.get("country") or {}).get("alpha2Code") or "") if isinstance(info.get("country"), dict) else ""
            return {"title": info.get("title"), "location": info.get("location"), "more": info.get("additionalLocations") or [],
                    "url": info.get("externalUrl"), "start": info.get("startDate"), "time": info.get("timeType") or "",
                    "text": _text(info.get("jobDescription"))[:20000], "code": code}
        details = _parallel([f"{base}/wday/cxs/{tenant}/{site}{j['externalPath']}" for j, _ in picked], wd_info,
                            workers=1, get=workday_json)
        for (j, posted), info in zip(picked, details):
            if info is None:
                continue
            locs = "; ".join([info["location"] or j["locationsText"] or ""] + info["more"])
            keep(info["title"] or j["title"], locs, info["url"] or f"{base}/{site}{j['externalPath']}",
                 _iso(info["start"]) or posted, info["time"], info["text"], info["code"])
    elif ats == "workable":
        d = http_json(f"https://apply.workable.com/api/v3/accounts/{slug}/jobs", {"query": "", "location": [], "department": [], "worktype": [], "remote": []})
        for j in d.get("results", []):
            loc = j.get("location") or {}
            posted = _iso(j.get("published"))
            if posted and posted < cutoff:
                continue
            det = http_json(f"https://apply.workable.com/api/v2/accounts/{slug}/jobs/{j.get('shortcode')}")
            body = "\n".join(_text(det.get(k)) for k in ("description", "requirements", "benefits") if det.get(k))
            keep(j.get("title"), ", ".join(x for x in (loc.get("city"), loc.get("region"), loc.get("country")) if x),
                 f"https://apply.workable.com/{slug}/j/{j.get('shortcode')}/", posted, j.get("type") or "", body, loc.get("countryCode") or "")
    elif ats == "phenom":
        host, site_country, lang, category = (slug.split("|") + [""] * 4)[:4]
        base = f"https://{host}/{site_country}/{lang.split('_')[0]}"
        search = {"lang": lang, "deviceType": "desktop", "country": site_country, "pageName": "search-results", "ddoKey": "refineSearch",
                  "sortBy": "", "subsearch": "", "jobs": True, "counts": False, "all_fields": [], "size": 100, "clearAll": False,
                  "jdsource": "facets", "isSliderEnable": False, "pageId": "page20", "siteType": "external", "keywords": "", "global": True,
                  "selected_fields": {"category": [category]} if category else {}, "locationData": {}}
        picked = []
        for page in range(PHENOM_MAX_PAGES):        # the list isn't sorted by date: read it all, keep the recent US / India ones
            d = http_json(f"https://{host}/widgets", {**search, "from": page * 100})
            rows = ((d.get("refineSearch") or {}).get("data") or {}).get("jobs") or []
            for j in rows:
                loc = j.get("cityStateCountry") or j.get("location") or ""
                posted = _iso(str(j.get("postedDate") or "").replace("+0000", "+00:00"))
                if j.get("jobSeqNo") and j.get("jobId") and country_of(loc) and not (posted and posted < cutoff) and wanted(j.get("title")):
                    picked.append(({"seq": j["jobSeqNo"], "id": j["jobId"], "title": j.get("title"), "location": loc,
                                    "type": j.get("type") or ""}, posted))
            if len(rows) < 100:
                break
        picked.sort(key=lambda x: x[1] or now, reverse=True)
        picked = picked[:PER_BOARD_CAP]
        detail = {"lang": lang, "deviceType": "desktop", "country": site_country, "pageName": "job", "ddoKey": "jobDetail"}
        bodies = _parallel([(f"https://{host}/widgets", {**detail, "jobSeqNo": j["seq"]}) for j, _ in picked],
                           lambda det: _text((((det.get("jobDetail") or {}).get("data") or {}).get("job") or {}).get("description"))[:20000])
        for (j, posted), body in zip(picked, bodies):
            if body is not None:
                keep(j["title"], j["location"], f"{base}/job/{j['id']}", posted, j["type"], body)
    else:
        raise ValueError(f"Unknown portal {ats}")
    jobs.sort(key=lambda x: x["posted"] or now, reverse=True)
    return jobs[:PER_BOARD_CAP]


# ------------------------------------------------------------------ the list of companies
def ensure_seed(conn) -> int:
    cur = conn.cursor()
    added = 0
    for ats, slug, company in SEED:
        cur.execute("SELECT id FROM career_boards WHERE ats = ? AND slug = ?", (ats, slug))
        if cur.fetchone():
            continue
        cur.execute("INSERT INTO career_boards (ats, slug, company, careers_url, found_via, active) VALUES (?, ?, ?, ?, 'starter list', 1)",
                    (ats, slug, company, _careers_url(ats, slug)))
        added += 1
    conn.commit()
    return added


def _careers_url(ats: str, slug: str) -> str:
    if ats == "workday":
        t, wd, site = slug.split("|")
        return f"https://{t}.{wd}.myworkdayjobs.com/{site}"
    if ats == "phenom":
        host, site_country, lang = slug.split("|")[:3]
        return f"https://{host}/{site_country}/{lang.split('_')[0]}"
    return {"greenhouse": f"https://job-boards.greenhouse.io/{slug}", "lever": f"https://jobs.lever.co/{slug}",
            "ashby": f"https://jobs.ashbyhq.com/{slug}", "smartrecruiters": f"https://jobs.smartrecruiters.com/{slug}",
            "workable": f"https://apply.workable.com/{slug}/"}.get(ats, "")


def phenom_board(url: str) -> Optional[Dict]:
    """A Phenom careers site (any domain - e.g. careers.teksystems.com/us/en): its page names the site's country and
    language. None when the page isn't a Phenom site."""
    url = (url or "").strip()
    if not re.match(r"^https?://", url):
        url = "https://" + url
    try:
        final_url, html = http_text(url)
    except Exception:
        return None
    if "phApp" not in html:
        return None
    lang = re.search(r'"locale"\s*:\s*"([a-z]{2}_[a-z]+)"', html)
    country = re.search(r'"country"\s*:\s*"([a-z]+)"', html)
    host = urlparse(final_url).hostname or ""
    if not (lang and country and host):
        return None
    slug = f"{host}|{country.group(1)}|{lang.group(1)}|"
    return {"ats": "phenom", "slug": slug, "careers_url": _careers_url("phenom", slug)}


def add_board(conn, url: str, company: str = "", found_via: str = "added by hand", check: bool = True) -> Dict:
    """Add a company by any of its careers / job links. With check, the feed must answer first."""
    b = parse_board_url(url) or (phenom_board(url) if check else None)
    if not b:
        return {"status": "unsupported", "error": "That link isn't on a supported careers portal (Greenhouse, Lever, Ashby, Workday, "
                                                  "SmartRecruiters, Workable, Phenom)."}
    cur = conn.cursor()
    cur.execute("SELECT id, company FROM career_boards WHERE ats = ? AND slug = ?", (b["ats"], b["slug"]))
    row = cur.fetchone()
    if row:
        return {"status": "exists", "id": row[0], "company": row[1], "ats": b["ats"]}
    name = (company or "").strip()[:150]
    if check:
        try:
            if b["ats"] == "greenhouse" and not name:
                name = (http_json(f"https://boards-api.greenhouse.io/v1/boards/{b['slug']}") or {}).get("name") or ""
            if b["ats"] == "phenom":                                # one page of its list is enough proof (a full read takes a minute)
                host, site_country, lang = b["slug"].split("|")[:3]
                http_json(f"https://{host}/widgets", {"lang": lang, "country": site_country, "pageName": "search-results",
                                                     "ddoKey": "refineSearch", "from": 0, "size": 1, "jobs": True, "global": True,
                                                     "siteType": "external", "keywords": "", "selected_fields": {}})["refineSearch"]
            else:
                fetch_board(b["ats"], b["slug"], name, days=3650)   # any answer at all proves the board exists
        except Exception as ex:
            return {"status": "error", "error": f"The {PORTAL_NAMES[b['ats']]} careers feed for '{b['slug']}' didn't answer ({str(ex)[:120]})."}
    first = b["slug"].split("|")[0]
    if b["ats"] == "phenom":                                        # careers.teksystems.com -> Teksystems
        first = first.split(".")[-2] if first.count(".") >= 1 else first
    name = name or first.replace("-", " ").title()
    cur.execute("INSERT INTO career_boards (ats, slug, company, careers_url, found_via, active) VALUES (?, ?, ?, ?, ?, 1)",
                (b["ats"], b["slug"], name, b["careers_url"], found_via))
    conn.commit()
    cur.execute("SELECT id FROM career_boards WHERE ats = ? AND slug = ?", (b["ats"], b["slug"]))
    return {"status": "added", "id": cur.fetchone()[0], "company": name, "ats": b["ats"]}


def discover(conn, limit_rows: int = 5000) -> int:
    """Companies found in the apply links / text of jobs we already have (Indeed, LinkedIn, Dice, emails ...)."""
    cur = conn.cursor()
    cur.execute("SELECT url, description FROM jobs ORDER BY id DESC LIMIT ?", (limit_rows,))
    found = {}
    for r in cur.fetchall():
        for b in find_board_links(f"{r[0] or ''} {r[1] or ''}"):
            found[(b["ats"], b["slug"])] = b
    added = 0
    for (ats, slug), b in found.items():
        cur.execute("SELECT id FROM career_boards WHERE ats = ? AND slug = ?", (ats, slug))
        if cur.fetchone():
            continue
        cur.execute("INSERT INTO career_boards (ats, slug, company, careers_url, found_via, active) VALUES (?, ?, ?, ?, 'found in a job link', 1)",
                    (ats, slug, slug.split("|")[0].replace("-", " ").title(), b["careers_url"]))
        added += 1
    conn.commit()
    return added


def list_boards(conn) -> List[Dict]:
    cur = conn.cursor()
    cur.execute("SELECT * FROM career_boards ORDER BY company")
    out = []
    for r in cur.fetchall():
        d = dict(r)
        d["portal"] = PORTAL_NAMES.get(d["ats"], d["ats"])
        out.append(d)
    return out


# ------------------------------------------------------------------ saving jobs
def _upsert_job(conn, job: Dict, ats: str, now: datetime) -> bool:
    """Insert a new job (True) or leave an existing one alone (False). scraped_at = posting time, never refreshed."""
    cur = conn.cursor()
    cur.execute("SELECT id FROM jobs WHERE url = ?", (job["url"],))
    if cur.fetchone():
        return False
    posted = (job["posted"] or now).astimezone(timezone.utc).strftime("%Y-%m-%d %H:%M:%S")
    desc = job["description"] or f"{job['title']} at {job['company']} ({job['location']})"
    cur.execute("""INSERT INTO jobs (title, company, location, job_type, salary, source, url, recruiter_email, recruiter_phone, recruiter_name,
                                     description, full_description, matched_skills, match_score, country, status, is_24h, is_seed_example, scraped_at)
                   VALUES (?, ?, ?, ?, '', ?, ?, '', '', '', ?, ?, '', 0, ?, 'Open', 1, 0, ?)""",
                (job["title"], job["company"], job["location"], job["job_type"], f"Company site ({PORTAL_NAMES[ats]})", job["url"],
                 desc[:1500], desc[:20000], job["country"], posted))
    return True


def sync_board(conn, board: Dict, now: Optional[datetime] = None, fetched: Optional[List[Dict]] = None, fetch_error: Optional[Exception] = None) -> Dict:
    """Read one board (or save what was already read for it - sync_all reads several at once) and record the result."""
    now = now or datetime.now(timezone.utc)
    cur = conn.cursor()
    try:
        if fetch_error is not None:
            raise fetch_error
        jobs = fetched if fetched is not None else fetch_board(board["ats"], board["slug"], board.get("company") or "", now=now)
        new = sum(1 for j in jobs if _upsert_job(conn, j, board["ats"], now))
        cur.execute("UPDATE career_boards SET last_checked_at = ?, last_job_count = ?, last_new = ?, last_error = '' WHERE id = ?",
                    (now.strftime("%Y-%m-%d %H:%M:%S"), len(jobs), new, board["id"]))
        conn.commit()
        return {"company": board.get("company"), "jobs": len(jobs), "new": new}
    except Exception as ex:
        try:
            conn.rollback()
        except Exception:
            pass
        cur = conn.cursor()
        cur.execute("UPDATE career_boards SET last_checked_at = ?, last_error = ? WHERE id = ?",
                    (now.strftime("%Y-%m-%d %H:%M:%S"), str(ex)[:300], board["id"]))
        conn.commit()
        logger.warning(f"Career board {board.get('ats')}/{board.get('slug')} failed: {ex}")
        return {"company": board.get("company"), "jobs": 0, "new": 0, "error": str(ex)[:200]}


PARALLEL_BOARDS = 2          # the server has 512 MB: two companies' postings in memory at a time
KEEP_DAYS = 21               # company-site jobs older than this are removed (unless an application uses them)


def prune_old(conn, now: Optional[datetime] = None) -> int:
    """Remove company-site jobs posted more than KEEP_DAYS ago that no application points to (keeps the table small)."""
    cutoff = ((now or datetime.now(timezone.utc)) - timedelta(days=KEEP_DAYS)).strftime("%Y-%m-%d %H:%M:%S")
    cur = conn.cursor()
    # the LIKE pattern is a parameter: a literal % next to parameters breaks the query on Postgres (psycopg2)
    cur.execute("""DELETE FROM jobs WHERE source LIKE ? AND scraped_at < ?
                   AND id NOT IN (SELECT job_id FROM applications)""", ("Company site%", cutoff))
    n = cur.rowcount or 0
    conn.commit()
    return n


def sync_all(conn, time_budget_s: float = 1500) -> Dict:
    """Read every active board (oldest-checked first), PARALLEL_BOARDS at a time; each board's jobs are saved
    as soon as it has been read, so a restart part-way keeps what was done (and the next run starts with the rest)."""
    import gc
    from concurrent.futures import FIRST_COMPLETED, ThreadPoolExecutor, wait
    started = time.monotonic()
    try:
        discover(conn)
    except Exception as ex:
        logger.warning(f"Career board discovery failed: {ex}")
    try:
        prune_old(conn)
    except Exception as ex:
        logger.warning(f"Old company-site jobs not pruned: {ex}")
    cur = conn.cursor()
    cur.execute("SELECT * FROM career_boards WHERE active = 1 ORDER BY COALESCE(last_checked_at, '') ASC, id ASC")
    boards = [dict(r) for r in cur.fetchall()]
    totals = {"boards": 0, "jobs": 0, "new": 0, "errors": 0}
    now = datetime.now(timezone.utc)

    def read(b):
        try:
            return b, fetch_board(b["ats"], b["slug"], b.get("company") or "", now=now), None
        except Exception as ex:
            return b, None, ex

    # A rolling window of PARALLEL_BOARDS companies: a finished company is saved and dropped before the next
    # one starts, so at most three companies' postings are ever in memory.
    pool = ThreadPoolExecutor(PARALLEL_BOARDS)
    queue = list(boards)
    wd_paused = [False]
    pending = set()
    running = {}
    try:
        while queue or pending:
            if wd_paused[0]:
                # Workday still said 429 after its retries: leave its other companies for the next run (they stay
                # oldest-checked, so they go first then) instead of asking more of them now
                queue = [b for b in queue if b.get("ats") != "workday"]
            while queue and len(pending) < PARALLEL_BOARDS and time.monotonic() - started <= time_budget_s:
                # at most one Workday company at a time (Workday rate-limits); the other slot takes the next non-Workday one
                busy_wd = any(running.get(f) == "workday" for f in pending)
                nxt = next((i for i, b in enumerate(queue) if not (busy_wd and b.get("ats") == "workday")), None)
                if nxt is None:
                    break
                b = queue.pop(nxt)
                fut = pool.submit(read, b)
                running[fut] = b.get("ats")
                pending.add(fut)
            if not pending:
                break
            done, pending = wait(pending, return_when=FIRST_COMPLETED)
            for fut in done:
                running.pop(fut, None)
                b, jobs, err = fut.result()
                r = sync_board(conn, b, now=now, fetched=jobs, fetch_error=err)
                if b.get("ats") == "workday" and err is not None and _status(err) == 429:
                    wd_paused[0] = True
                    totals["workday_paused"] = True
                totals["boards"] += 1
                totals["jobs"] += r["jobs"]
                totals["new"] += r["new"]
                totals["errors"] += 1 if r.get("error") else 0
            del done, fut, jobs
            gc.collect()            # free those companies' postings before the next ones
    finally:
        pool.shutdown(wait=False, cancel_futures=True)
    return totals


LOCK_KEY = "career_sync_started"


def claim_sync(conn, minutes: int = 40) -> bool:
    """One sync at a time across the server's workers: True if this one may run (no other started in the last `minutes`)."""
    cur = conn.cursor()
    now = datetime.now(timezone.utc)
    cur.execute("SELECT meta_value FROM app_meta WHERE meta_key = ?", (LOCK_KEY,))
    row = cur.fetchone()
    if row and row[0]:
        try:
            if now - datetime.strptime(row[0], "%Y-%m-%d %H:%M:%S").replace(tzinfo=timezone.utc) < timedelta(minutes=minutes):
                return False
        except ValueError:
            pass
    stamp = now.strftime("%Y-%m-%d %H:%M:%S")
    if row:
        cur.execute("UPDATE app_meta SET meta_value = ? WHERE meta_key = ?", (stamp, LOCK_KEY))
    else:
        cur.execute("INSERT INTO app_meta (meta_key, meta_value) VALUES (?, ?)", (LOCK_KEY, stamp))
    conn.commit()
    return True


def release_sync(conn):
    cur = conn.cursor()
    cur.execute("UPDATE app_meta SET meta_value = '' WHERE meta_key = ?", (LOCK_KEY,))
    conn.commit()
