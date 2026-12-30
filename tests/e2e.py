import atexit, json, subprocess, sys, time, os

HERE = os.path.dirname(os.path.abspath(__file__))
OUT = os.path.join(HERE, "screenshots")
os.makedirs(OUT, exist_ok=True)
from playwright.sync_api import sync_playwright

EXT = os.path.dirname(HERE)
srv = subprocess.Popen([sys.executable, "-m", "http.server", "8765", "--bind", "127.0.0.1", "--directory", EXT],
                       stdout=subprocess.DEVNULL, stderr=subprocess.DEVNULL)
atexit.register(srv.terminate)
time.sleep(1)

MOCK_CHROME = """
window.chrome = {
  storage: { local: {
    _d: { anthropicKey: 'sk-ant-test', githubToken: '' },
    get: async (defs) => Object.assign({}, defs, window.chrome.storage.local._d),
    set: async (v) => Object.assign(window.chrome.storage.local._d, v),
  }},
  runtime: {
    openOptionsPage: () => {}, getURL: (p) => '/' + p,
    reload: () => { window.extensionReloaded = true; },
    getManifest: () => ({
      host_permissions: ['https://github.com/*', 'https://gitlab.com/*'],
      optional_host_permissions: window.oldManifest ? undefined : ['https://*/*', 'http://*/*'],
    }),
  },
  action: { openPopup: async () => {} },
  permissions: {
    onAdded: { addListener: (fn) => { window.sitesAdded = fn; } },
    onRemoved: { addListener: (fn) => { window.sitesRemoved = fn; } },
    getAll: async () => ({ origins: [...chrome.runtime.getManifest().host_permissions, ...window.originsGranted] }),
    request: async ({origins}) => {
      window.siteRequests.push(origins);
      if (window.siteError) throw new Error(window.siteError);
      if (window.denySite) return false;
      window.originsGranted.push(...origins);
      sessionStorage.setItem('sites', JSON.stringify(window.originsGranted));
      window.sitesAdded?.();
      return true;
    },
    remove: async ({origins}) => {
      window.originsGranted = window.originsGranted.filter(o => !origins.includes(o));
      sessionStorage.setItem('sites', JSON.stringify(window.originsGranted));
      window.sitesRemoved?.();
      return true;
    },
  },
  tabs: {
    query: async () => [{ id: 7, index: 0, url: window.mockTab || 'https://github.com/acme/portal/pull/128' }],
    create: async () => {}, onUpdated: { addListener: () => {} },
  },
  scripting: { executeScript: async () => [{ result: null }] },
};
window.originsGranted = JSON.parse(sessionStorage.getItem('sites') || '[]');
window.siteRequests = [];
"""

DIFF = open(os.path.join(HERE, "fixtures", "sample.diff")).read()
REVIEW = {
  "verdict": "request_changes", "quality_score": 4,
  "score_reason": "The district filter lets request data change the SQL query.",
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
     "title": "District filter inserts raw input into SQL", "detail": "A crafted `district` value can change the query and return records from other districts.",
     "fix_steps": ["Validate `district` as an integer before building the query.",
                   "Replace `whereRaw` with `$query->where('district_id', $request->district)`."]},
    {"severity": "major", "category": "Reusability", "file": "resources/js/pages/BeneficiarySearch.vue", "line": "88-97",
     "title": "Search results duplicate the shared date formatter", "detail": "Changes to the date format in `utils/date.js` will bypass the local formatter.",
     "fix_steps": ["Import `formatDate` from `@/utils/date`.", "Replace the local formatter with `formatDate` in the results table."]},
    {"severity": "minor", "category": "Error handling", "file": "resources/js/pages/BeneficiarySearch.vue", "line": "61",
     "title": "Failed searches look like empty results", "detail": "When the API fails, the `catch` block logs the error and leaves the table empty.",
     "fix_steps": ["Set a search error in the `catch` block.", "Show the error in place of the empty table.", "Clear it when the next search starts."]},
    {"severity": "nit", "category": "Code quality", "file": "app/Http/Controllers/BeneficiaryController.php", "line": "18",
     "title": "Unused `Str` import", "detail": "The controller never calls `Illuminate\\Support\\Str`.",
     "fix_steps": ["Remove `use Illuminate\\Support\\Str;`."]}],
  "strengths": ["Clean separation between controller and service.", "Pagination added from the start."],
  "questions": ["Should block officers only see their own district's beneficiaries?"]
}

captured = {}
with sync_playwright() as p:
    # Use installed Chrome when Playwright's own Chromium is unavailable.
    b = p.chromium.launch(channel=None if os.path.exists(p.chromium.executable_path) else "chrome")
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
        # A signed-out page triggers the API fallback without a network error in the console.
        page.route("https://github.com/**", lambda route: route.fulfill(status=200, body="<html>Sign in</html>"))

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
        page.wait_for_selector(".pr-title", timeout=15000)
        first = page.locator("article.issue").first
        assert first.locator("h3").inner_text() == REVIEW["issues"][0]["title"]
        assert first.locator(".issue-parameter strong").inner_text() == "Security"
        first.locator(".issue-loc a[href$='R42']").wait_for(timeout=5000)
        assert first.locator(".issue-fix li").all_text_contents() == [s.replace("`", "") for s in REVIEW["issues"][0]["fix_steps"]]
        assert first.locator(".issue-fix code").count() == 3
        assert page.locator(".issue-fix ol").count() == 4
        page.screenshot(path=f"{OUT}/shot_report_{scheme}.png", full_page=True)
        page.locator(".issues-card").screenshot(path=f"{OUT}/shot_issues_{scheme}.png", style=".topbar { visibility: hidden }")
        page.click("#commentPr")
        comment = page.locator("dialog textarea").input_value()
        assert "**Parameter** Security · `app/Services/BeneficiaryService.php:42`" in comment
        assert "**How to fix**\n\n1. Validate `district`" in comment and "2. Replace `whereRaw`" in comment
        page.get_by_role("button", name="Cancel").click()
        page.locator("#downloadMenu summary").click()
        with page.expect_download() as download:
            page.click("#downloadMd")
        assert download.value.path().read_text() == comment
        page.emulate_media(media="print")
        assert page.locator(".issue-fix ol:visible").count() == 4
        page.emulate_media(media="screen")
        # filter click
        page.click("button.filter:has-text('Critical')")
        assert page.locator(".issue:visible").count() == 1 and first.is_visible()
        # The issues-only PDF includes every finding even with an active filter.
        page.emulate_media(media="print")
        page.evaluate("document.body.classList.add('print-issues')")
        assert page.locator(".issue:visible").count() == 4
        assert page.locator(".issue-fix li:visible").count() == 8
        assert page.locator(".filters").is_hidden()
        page.evaluate("document.body.classList.remove('print-issues')")
        page.emulate_media(media="screen")
        # reload restores from sessionStorage
        page.reload()
        page.wait_for_selector(".pr-title", timeout=5000)
        assert first.locator(".issue-fix li").count() == 2
        page.set_viewport_size({"width": 390, "height": 850})
        assert page.locator(".issue").evaluate_all("(items) => items.every(i => i.scrollWidth <= i.clientWidth)")
        page.locator(".issues-card").screenshot(path=f"{OUT}/shot_issues_narrow_{scheme}.png", style=".topbar { visibility: hidden }")
        # A pre-upgrade review must retain its fix and render code as literal text.
        page.evaluate("""() => {
          const saved = JSON.parse(sessionStorage.getItem('review:1'));
          const issue = saved.review.issues[0];
          delete issue.fix_steps;
          issue.suggestion = 'Remove `<em>raw</em>`.';
          sessionStorage.setItem('review:1', JSON.stringify(saved));
        }""")
        page.reload()
        assert first.locator(".issue-fix li").inner_text() == "Remove <em>raw</em>."
        assert first.locator(".issue-fix em").count() == 0
        print(scheme, "console errors:", errors)
        assert not errors
        ctx.close()

    # options + popup
    ctx = b.new_context(viewport={"width": 900, "height": 1100})
    page = ctx.new_page()
    page.add_init_script(MOCK_CHROME)
    page.goto("http://localhost:8765/options.html")
    page.wait_for_timeout(500)
    page.screenshot(path=OUT + "/shot_options.png", full_page=True)
    assert page.locator("#autoPopup").input_value() == "sites"
    assert page.locator("#siteList li").count() == 2
    assert page.locator("#siteList button").count() == 0
    for invalid in ["https://*.example.org", "https://%2A.example.org", "file:///tmp/a", "https://name:token@git.example.org", "https://github.com/"]:
        page.fill("#siteUrl", invalid)
        page.click("#addSite")
        assert page.evaluate("window.siteRequests") == [], (invalid, page.evaluate("window.siteRequests"))
    page.fill("#siteUrl", "https://git.example.org/team/project/-/merge_requests/12?tab=changes")
    page.evaluate("window.denySite = true")
    page.click("#addSite")
    assert "declined" in page.locator("#siteStatus").inner_text()
    assert page.locator("#siteList li").count() == 2
    page.evaluate("window.denySite = false")
    page.click("#addSite")
    assert page.evaluate("originsGranted") == ["https://git.example.org/*"]
    assert page.locator("#siteUrl").input_value() == ""
    page.fill("#siteUrl", "git.example.org/")
    page.press("#siteUrl", "Enter")
    assert "already" in page.locator("#siteStatus").inner_text()
    assert page.evaluate("siteRequests.length") == 2
    page.fill("#siteUrl", "git.second.example")
    page.press("#siteUrl", "Enter")
    page.reload()
    page.locator("#siteList li").nth(3).wait_for()
    page.get_by_role("button", name="Remove https://git.second.example").click()
    assert page.evaluate("originsGranted") == ["https://git.example.org/*"]
    assert page.locator("#siteList li").count() == 3
    page.locator("#git-websites").screenshot(path=OUT + "/shot_git_websites.png")
    page.evaluate("window.originsGranted = []; window.sitesRemoved()")
    page.wait_for_selector("#siteList button", state="detached")
    page.select_option("#autoPopup", "requests")
    page.click("#save")
    assert page.evaluate("chrome.storage.local._d.autoPopup") == "requests"
    page2 = ctx.new_page()
    page2.set_viewport_size({"width": 330, "height": 260})
    page2.add_init_script(MOCK_CHROME)
    page2.goto("http://localhost:8765/popup.html")
    page2.wait_for_selector("#review")
    assert page2.locator("#site-access").is_hidden()
    assert page2.locator("#manage-sites").get_attribute("href") == "options.html#git-websites"
    page2.screenshot(path=OUT + "/shot_popup.png")
    page2.add_init_script("window.mockTab = sessionStorage.getItem('mockTab')")
    page2.evaluate("sessionStorage.setItem('mockTab', 'https://git.example.org/?project=private')")
    page2.reload()
    page2.wait_for_selector("#not-pr")
    href = page2.locator("#manage-sites").get_attribute("href")
    assert href == "options.html?site=https%3A%2F%2Fgit.example.org#git-websites"
    page2.goto("http://localhost:8765/" + href)
    page2.wait_for_function("document.querySelector('#siteUrl').value === 'https://git.example.org'")
    assert page2.evaluate("siteRequests") == []
    page2.evaluate("sessionStorage.setItem('mockTab', 'https://git.example.org/teams/app/-/merge_requests/18')")
    page2.goto("http://localhost:8765/popup.html")
    page2.click("#site-access")
    assert page2.evaluate("window.originsGranted") == ["https://git.example.org/*"]
    assert "Disable" in page2.locator("#site-access").inner_text()
    page2.click("#site-access")
    assert page2.evaluate("window.originsGranted") == []
    page2.evaluate("window.denySite = true")
    page2.click("#site-access")
    assert "Access declined" in page2.locator("#site-status").inner_text()
    assert page2.locator("#review").is_enabled()
    for view, button, status in [("popup.html", "#site-access", "#site-status"), (href, "#addSite", "#siteStatus")]:
        page2.goto("http://localhost:8765/" + view)
        if view == href:
            page2.wait_for_function("document.querySelector('#siteUrl').value === 'https://git.example.org'")
        page2.evaluate("window.siteError = 'Blocked by policy.'")
        page2.click(button)
        assert "Blocked by policy." in page2.locator(status).inner_text()
        assert page2.locator(button).is_enabled()
        assert page2.evaluate("siteRequests") == [["https://git.example.org/*"]]
        assert page2.evaluate("!window.extensionReloaded")

    # Updated scripts can run against an old manifest until the unpacked extension reloads.
    page2.add_init_script("window.oldManifest = true")
    for view in ["popup.html", href]:
        page2.goto("http://localhost:8765/" + view)
        reload_button = page2.get_by_role("button", name="Reload extension")
        reload_button.wait_for()
        assert page2.evaluate("!window.extensionReloaded")
        if view == "popup.html":
            assert page2.locator("#review").is_enabled()
        else:
            assert page2.locator("#siteUrl").is_disabled()
            assert page2.locator("#save").is_enabled()
        reload_button.click()
        assert page2.evaluate("window.extensionReloaded")
        assert page2.evaluate("siteRequests") == []
    b.close()

h = captured["headers"]
print("anthropic headers ok:", h.get("x-api-key") == "sk-ant-test", h.get("anthropic-version"), h.get("anthropic-dangerous-direct-browser-access"))
body = captured["body"]
print("model:", body["model"], "tool_choice:", body["tool_choice"], "max_tokens:", body["max_tokens"])
print("E2E passed. Screenshots in", OUT)
