/**
 * The newsletter archive on /resources: past issues, read from Kit when the
 * site is built.
 *
 * Only issues that are public in Kit appear (the "publish to web" option on a
 * broadcast). An issue sent to members but left private stays private: the
 * archive links to Kit's own web page for each issue, and a private issue has
 * none. Nothing here decides what is public; Kit does.
 *
 * The site is a static export, so this runs at build time, not on each visit.
 * The deploy workflow rebuilds the site every morning as well as on every
 * merge, so a newly published issue shows up by the next day without anyone
 * opening a pull request.
 *
 * KIT_API_KEY is a GitHub Actions secret. It is deliberately not NEXT_PUBLIC_:
 * it is read here on the build machine and never shipped to the browser.
 * Without it (a laptop preview, or before the secret is set) the archive is
 * simply empty and the section shows its "join to receive it" text instead.
 */

export type NewsletterIssue = {
  id: number;
  subject: string;
  /** One-line teaser, from the broadcast's preview text or description. */
  preview: string | null;
  /** The day the issue went out in Melbourne, as YYYY-MM-DD (what formatDate takes). */
  date: string;
  /** Kit's public web page for the issue. */
  url: string;
};

const KIT = "https://api.kit.com/v4";

/** Kit's timestamps are UTC. An issue sent at 8am in Melbourne is the evening
 *  before in UTC, so the day is taken in Melbourne time. en-CA formats as
 *  YYYY-MM-DD. */
function melbourneDay(iso: string): string {
  return new Date(iso).toLocaleDateString("en-CA", { timeZone: "Australia/Melbourne" });
}

type KitBroadcast = {
  id: number;
  subject: string | null;
  preview_text: string | null;
  description: string | null;
  public: boolean;
  public_url: string | null;
  published_at: string | null;
  send_at: string | null;
  created_at: string;
};

/** Newest first. Empty when there is no key, nothing is public yet, or Kit
 *  could not be reached. */
export async function getNewsletterIssues(): Promise<NewsletterIssue[]> {
  const key = process.env.KIT_API_KEY;
  if (!key) return [];

  try {
    const all: KitBroadcast[] = [];
    let after = "";
    // Cursor pagination. The page cap is a guard against looping forever on a
    // bad cursor, far above anything ASME will send.
    for (let page = 0; page < 20; page++) {
      const res = await fetch(
        `${KIT}/broadcasts?status=completed&per_page=500${after && `&after=${encodeURIComponent(after)}`}`,
        // No `cache` option on purpose. "no-store" tells Next this page must be
        // rendered on each visit, which a static export cannot do, so the
        // build refused the fetch. Left unset, it runs once per build, which
        // is what is wanted: the daily rebuild is what keeps it fresh.
        { headers: { "X-Kit-Api-Key": key, Accept: "application/json" } },
      );
      if (!res.ok) throw new Error(`Kit answered ${res.status} ${res.statusText}`);
      const data = (await res.json()) as {
        broadcasts?: KitBroadcast[];
        pagination?: { has_next_page?: boolean; end_cursor?: string };
      };
      all.push(...(data.broadcasts ?? []));
      if (!data.pagination?.has_next_page || !data.pagination.end_cursor) break;
      after = data.pagination.end_cursor;
    }

    return all
      .filter((b) => b.public && b.public_url && b.subject)
      .map((b) => {
        const subject = b.subject!.trim();
        // The CRM sends the subject as the description too, so a teaser that
        // only repeats the subject is dropped rather than shown twice.
        const teaser = (b.preview_text || b.description || "").trim();
        return {
          id: b.id,
          subject,
          preview: teaser && teaser !== subject ? teaser : null,
          date: melbourneDay(b.published_at ?? b.send_at ?? b.created_at),
          url: b.public_url!,
        };
      })
      .sort((a, b) => b.date.localeCompare(a.date));
  } catch (err) {
    // A Kit outage must not stop the rest of the site deploying, so the build
    // carries on without the archive. "::warning::" makes this a visible
    // yellow warning on the GitHub Actions run rather than a buried log line.
    console.warn(`::warning::Newsletter archive skipped, Kit could not be read: ${String(err)}`);
    return [];
  }
}
