export const GROWTH_DESKS = Object.freeze({
  funding: Object.freeze({
    heading: "IFund funding scout",
    topic: "ifund-funding-scout",
    intro: "Research for Interplanetary Fund itself. Record no-fee options or confirmed waivers, the deadline and its time zone, why IFund may qualify, and the next step. A lead is not an application or received funding.",
    empty: "No funding leads have been recorded for this account.",
    title: "Opportunity",
    summary: "Eligibility and zero-cost evidence",
    details: "Deadline, unknowns and next step",
  }),
  marketing: Object.freeze({
    heading: "IFund marketing progress",
    topic: "ifund-marketing-progress",
    intro: "Private findings and progress for IFund. Separate ideas and drafts from verified publication or results. This log does not connect accounts, contact people, or publish.",
    empty: "No marketing updates have been recorded for this account.",
    title: "Update title",
    summary: "Finding or progress",
    details: "Status, what was checked, blockers and next step",
  }),
});

export function publicSourceUrl(value) {
  if (!value) return null;
  try {
    const url = new URL(value);
    if (url.protocol !== "https:" || url.username || url.password) return null;
    return url.href;
  } catch {
    return null;
  }
}

export async function renderGrowth(shell, { key, owner, db, el, day, stillCurrent }) {
  const desk = GROWTH_DESKS[key];
  const messages = el("div", { "aria-live": "polite", class: "muted" });
  const results = el("div", { class: "growth-stack" });
  const refresh = el("button", { type: "button", class: "ghost growth-reload", text: "Refresh", onclick: () => load() });
  const formMessage = el("div", { "aria-live": "polite", class: "muted" });
  const title = el("input", { required: "", maxlength: "300" });
  const summary = el("textarea", { required: "", maxlength: "5000", rows: "2" });
  const details = el("textarea", { maxlength: "6000", rows: "2" });
  const sourceUrl = el("input", { type: "url", maxlength: "2000", placeholder: "https://…" });
  const label = (text, input) => el("label", {}, [el("span", { text }), input]);
  const save = el("button", { class: "primary", type: "submit", text: key === "funding" ? "Save lead" : "Save update" });
  const form = el("form", { class: "growth-form", onsubmit: submit }, [
    label(desk.title, title), label(desk.summary, summary), label(desk.details + " (optional)", details),
    label("Public source link (optional)", sourceUrl), save, formMessage,
  ]);
  const panel = el("div", { class: "growth-stack" }, [
    el("div", { class: "muted", text: desk.intro }), refresh, messages, results,
    el("details", {}, [el("summary", { text: key === "funding" ? "Record a funding lead" : "Record a marketing update" }), form]),
  ]);
  shell.append(panel);
  let loading = false;

  async function load() {
    if (loading) return;
    loading = true;
    refresh.disabled = true;
    messages.className = "muted";
    messages.textContent = "Loading saved records…";
    try {
      const { data, error } = await db.from("research_entries")
        .select("id,title,summary,body,status,agent_name,created_at,research_sources(title,url,check_status)")
        .eq("owner_id", owner).eq("topic", desk.topic).order("created_at", { ascending: false }).limit(50);
      if (!stillCurrent()) return;
      if (error) throw error;
      const rows = Array.isArray(data) ? data : [];
      results.replaceChildren(...rows.map(row => {
        const sources = Array.isArray(row.research_sources) ? row.research_sources : [];
        const list = sources.map(source => {
          const url = publicSourceUrl(source.url);
          return el("li", {}, [url
            ? el("a", { href: url, target: "_blank", rel: "noopener noreferrer", text: source.title || "Source", style: "color:var(--accent)" })
            : el("span", { text: source.title || "Source not linked" }),
            el("span", { class: "muted", text: " · " + (source.check_status || "unchecked") }),
          ]);
        });
        return el("article", { class: "growth-item" }, [
          el("h3", { text: row.title }),
          el("div", { class: "muted", text: [row.agent_name || "Manual note", day(row.created_at), "Review: " + (row.status || "unknown")].filter(Boolean).join(" · ") }),
          row.summary && el("p", { text: row.summary }),
          row.body && el("p", { text: row.body }),
          list.length ? el("ul", {}, list) : null,
        ]);
      }));
      messages.textContent = rows.length ? `Showing ${rows.length} newest saved record${rows.length === 1 ? "" : "s"}.` : desk.empty;
    } catch {
      if (!stillCurrent()) return;
      messages.className = "err";
      messages.textContent = "Could not load saved records. Try Refresh.";
    } finally {
      refresh.disabled = false;
      loading = false;
    }
  }

  async function submit(event) {
    event.preventDefault();
    if (save.disabled || !stillCurrent()) return;
    const titleText = title.value.trim();
    const summaryText = summary.value.trim();
    const link = sourceUrl.value.trim();
    const safeLink = publicSourceUrl(link);
    formMessage.className = "err";
    if (!titleText || !summaryText) {
      formMessage.textContent = "Enter a title and a finding before saving.";
      return;
    }
    if (link && !safeLink) {
      formMessage.textContent = "Use a public HTTPS link without credentials.";
      return;
    }
    save.disabled = true;
    formMessage.className = "muted";
    formMessage.textContent = "Saving…";
    try {
      const { error, data } = await db.rpc("record_ifund_growth_note", {
        p_topic: desk.topic, p_title: titleText, p_summary: summaryText,
        p_body: details.value.trim() || null, p_source_url: safeLink,
      });
      if (!stillCurrent()) return;
      if (error || typeof data !== "string" || !data) throw error || new Error("No receipt");
      form.reset();
      formMessage.className = "ok";
      formMessage.textContent = "Saved to your executive workspace.";
      await load();
    } catch {
      if (!stillCurrent()) return;
      formMessage.className = "err";
      formMessage.textContent = "A save receipt was not returned. Refresh to check before retrying.";
    } finally {
      save.disabled = false;
    }
  }
  await load();
}

export async function renderApplications(shell, { db, el, day, stillCurrent }) {
  const results = el("div", { class: "growth-stack" }, [el("div", { class: "muted", text: "Loading applications…" })]);
  shell.append(el("div", { class: "muted", text: "Tracked application status is separate from confirmed receipt, awards, and cleared funds." }), results);
  try {
    const { data, error } = await db.from("application_submissions")
      .select("program,funder,program_url,status,submitted_on,submitted_at,deadline_at,deadline_note,fee_status,next_action")
      .order("updated_at", { ascending: false }).limit(50);
    if (!stillCurrent()) return;
    if (error) throw error;
    const rows = Array.isArray(data) ? data : [];
    results.replaceChildren(...(rows.length ? rows.map(row => {
      const link = publicSourceUrl(row.program_url);
      const status = row.status === "submitted" ? "Recorded as submitted" : String(row.status || "unknown").replaceAll("_", " ");
      const submitted = row.submitted_on || (row.submitted_at ? day(row.submitted_at) : "");
      const timing = [
        submitted && "Submitted date: " + submitted,
        row.deadline_note || (row.deadline_at && "Deadline: " + day(row.deadline_at)),
      ].filter(Boolean).join(" · ");
      return el("article", { class: "growth-item" }, [
        el("h3", { text: row.program }),
        el("div", { class: "muted", text: [row.funder, status, "Fee: " + String(row.fee_status || "unknown").replaceAll("_", " ")].filter(Boolean).join(" · ") }),
        timing && el("p", { text: timing }),
        row.next_action && el("p", { text: "Next: " + row.next_action }),
        link && el("a", { href: link, target: "_blank", rel: "noopener noreferrer", text: "Official program", style: "color:var(--accent)" }),
      ]);
    }) : [el("div", { class: "muted", text: "No grant applications recorded." })]));
  } catch {
    if (!stillCurrent()) return;
    results.replaceChildren(el("div", { class: "err", text: "Could not load grant applications. Reopen Funding to try again." }));
  }
}
