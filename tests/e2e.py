import json, subprocess, sys, time, os

HERE = os.path.dirname(os.path.abspath(__file__))
OUT = os.path.join(HERE, "screenshots")
os.makedirs(OUT, exist_ok=True)
from playwright.sync_api import sync_playwright

EXT = os.path.dirname(HERE)
srv = subprocess.Popen([sys.executable, "-m", "http.server", "8765", "--directory", EXT],
                       stdout=subprocess.DEVNULL, stderr=subprocess.DEVNULL)
time.sleep(1)

MOCK_CHROME = """
window.chrome = {
  storage: { local: {
    _d: { anthropicKey: 'sk-ant-test', githubToken: '' },
    get: async (defs) => Object.assign({}, defs, window.chrome.storage.local._d),
    set: async (v) => Object.assign(window.chrome.storage.local._d, v),
  }},
  runtime: { openOptionsPage: () => {}, getURL: (p) => '/' + p },
  tabs: { query: async () => [{ id: 7, index: 0, url: 'https://github.com/acme/portal/pull/128' }], create: async () => {} },
  scripting: { executeScript: async () => [{ result: null }] },
};
"""

DIFF = open(os.path.join(HERE, "fixtures", "sample.diff")).read()
REVIEW = {
  "verdict": "approve_with_suggestions", "quality_score": 7,
  "summary": "Adds a beneficiary search screen to the scholarship portal. Officers can filter applicants by district, scheme and status, with results paginated from a new API endpoint.",
  "changes": [
    {"area": "API", "description": "New GET /api/beneficiaries endpoint with district, scheme and status filters."},
    {"area": "Frontend", "description": "BeneficiarySearch.vue page with filter form and results table."},
    {"area": "Validation", "description": "Request validation for filter parameters."}],
  "checklist": [
    {"criterion": "Code quality", "status": "pass", "note": "Readable, well-named functions."},
    {"criterion": "Reusability", "status": "concern", "note": "Date formatting duplicated instead of using the shared formatter."},
    {"criterion": "Design", "status": "pass", "note": "Follows the existing controller/service split."},
    {"criterion": "Error handling", "status": "concern", "note": "API errors are not shown to the user."},
    {"criterion": "Security", "status": "fail", "note": "District filter is concatenated into raw SQL."},
    {"criterion": "Performance", "status": "pass", "note": "Results are paginated."},
    {"criterion": "Tests", "status": "not_applicable", "note": "The project has no tests for this module."}],
  "issues": [
    {"severity": "critical", "category": "Security", "file": "app/Services/BeneficiaryService.php", "line": "42",
     "title": "SQL injection through district filter", "detail": "The district value from the request is concatenated into a raw WHERE clause, so a crafted value can read or modify any table.",
     "suggestion": "$query->where('district_id', $request->integer('district'));"},
    {"severity": "major", "category": "Reusability", "file": "resources/js/pages/BeneficiarySearch.vue", "line": "88-97",
     "title": "Duplicated date formatting", "detail": "This re-implements the dd-mm-yyyy formatting that already exists in utils/date.js.", "suggestion": "import { formatDate } from '@/utils/date';"},
    {"severity": "minor", "category": "Error handling", "file": "resources/js/pages/BeneficiarySearch.vue", "line": "61",
     "title": "Failed requests fail silently", "detail": "The catch block only logs to the console; officers see an empty table.", "suggestion": ""},
    {"severity": "nit", "category": "Code quality", "file": "app/Http/Controllers/BeneficiaryController.php", "line": "18",
     "title": "Unused import", "detail": "Illuminate\\Support\\Str is imported but never used.", "suggestion": ""}],
  "strengths": ["Clean separation between controller and service.", "Pagination added from the start."],
  "questions": ["Should block officers only see their own district's beneficiaries?"]
}

captured = {}
with sync_playwright() as p:
    b = p.chromium.launch()
    for scheme in ["light", "dark"]:
        ctx = b.new_context(viewport={"width": 1200, "height": 900}, color_scheme=scheme)
        page = ctx.new_page()
        errors = []
        page.on("console", lambda m: errors.append(m.text) if m.type == "error" else None)
        page.on("pageerror", lambda e: errors.append(str(e)))
        page.add_init_script(MOCK_CHROME)

        def gh(route):
            accept = route.request.headers.get("accept", "")
            if "diff" in accept:
                route.fulfill(status=200, body=DIFF, content_type="text/plain")
            else:
                route.fulfill(status=200, content_type="application/json", body=json.dumps({
                    "title": "Beneficiary search with district and scheme filters", "body": "Adds search page.",
                    "user": {"login": "ravi-dev"}, "head": {"ref": "feature/beneficiary-search"}, "base": {"ref": "develop"},
                    "state": "open", "draft": False}))
        page.route("https://api.github.com/**", gh)
        # force the no-token session path to fail so the API mock above is used
        page.route("https://github.com/**", lambda route: route.fulfill(status=404, body="nf"))

        def anth(route):
            time.sleep(0.2)
            captured["headers"] = route.request.headers
            captured["body"] = json.loads(route.request.post_data)
            route.fulfill(status=200, content_type="application/json", body=json.dumps({
                "model": "claude-sonnet-5-5", "stop_reason": "tool_use",
                "usage": {"input_tokens": 6234, "output_tokens": 1180},
                "content": [{"type": "tool_use", "id": "t1", "name": "submit_review", "input": REVIEW}]}))
        page.route("https://api.anthropic.com/**", anth)

        url = "http://localhost:8765/report.html?tab=7&url=" + "https%3A%2F%2Fgithub.com%2Facme%2Fportal%2Fpull%2F128" + "&model=claude-sonnet-5-5&job=1"
        page.goto(url)
        page.wait_for_timeout(500)
        page.wait_for_selector(".pr-title", timeout=15000)
        page.screenshot(path=f"{OUT}/shot_report_{scheme}.png", full_page=True)
        # filter click
        page.click("button.filter:has-text('Critical')")
        assert page.locator(".issue").count() == 1
        # reload restores from sessionStorage
        page.reload()
        page.wait_for_selector(".pr-title", timeout=5000)
        print(scheme, "console errors:", errors)
        ctx.close()

    # options + popup
    ctx = b.new_context(viewport={"width": 900, "height": 1100})
    page = ctx.new_page()
    page.add_init_script(MOCK_CHROME)
    page.goto("http://localhost:8765/options.html")
    page.wait_for_timeout(500)
    page.screenshot(path=OUT + "/shot_options.png", full_page=True)
    page2 = ctx.new_page()
    page2.set_viewport_size({"width": 330, "height": 260})
    page2.add_init_script(MOCK_CHROME)
    page2.goto("http://localhost:8765/popup.html")
    page2.wait_for_timeout(500)
    page2.screenshot(path=OUT + "/shot_popup.png")
    b.close()
srv.terminate()

h = captured["headers"]
print("anthropic headers ok:", h.get("x-api-key") == "sk-ant-test", h.get("anthropic-version"), h.get("anthropic-dangerous-direct-browser-access"))
body = captured["body"]
print("model:", body["model"], "tool_choice:", body["tool_choice"], "max_tokens:", body["max_tokens"])
print("E2E passed. Screenshots in", OUT)
