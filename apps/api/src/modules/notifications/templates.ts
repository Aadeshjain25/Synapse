/** Plain, short emails. Every one has a text version and one clear link. */
export interface Email {
  subject: string;
  text: string;
  html: string;
}

const esc = (s: string) =>
  s
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;');

function layout(
  lines: string[],
  button: { label: string; url: string } | null,
  support: string,
  webUrl: string,
): string {
  const body = lines
    .map((l) => `<p style="margin:0 0 14px">${esc(l)}</p>`)
    .join('');
  const cta = button
    ? `<p style="margin:22px 0"><a href="${esc(button.url)}" style="background:#8b5cf6;color:#fff;text-decoration:none;padding:10px 18px;border-radius:8px;font-weight:600;display:inline-block">${esc(button.label)}</a></p>`
    : '';
  return `<!doctype html><html><body style="margin:0;background:#f6f6f8;padding:24px;font-family:-apple-system,Segoe UI,Roboto,Helvetica,Arial,sans-serif;color:#18181b;font-size:15px;line-height:1.55">
<div style="max-width:520px;margin:0 auto;background:#fff;border-radius:12px;padding:28px;border:1px solid #e4e4e7">
<table role="presentation" cellpadding="0" cellspacing="0" style="margin:0 0 22px"><tr><td style="padding-right:10px"><img src="${esc(webUrl)}/email-logo.png" width="32" height="32" alt="Synapse" style="display:block;border-radius:8px"></td><td style="font-weight:700;font-size:17px;color:#18181b">Synapse</td></tr></table>
${body}${cta}
<p style="margin:24px 0 0;color:#71717a;font-size:13px">Questions? Reply to this email or write to ${esc(support)}.</p>
</div></body></html>`;
}

function make(
  subject: string,
  lines: string[],
  button: { label: string; url: string } | null,
  c: Ctx,
): Email {
  const support = c.support;
  const text = [
    ...lines,
    ...(button ? [`${button.label}: ${button.url}`] : []),
    '',
    `Questions? Reply to this email or write to ${support}.`,
  ].join('\n\n');
  return { subject, text, html: layout(lines, button, support, c.webUrl) };
}

export interface Ctx {
  webUrl: string;
  support: string;
}

export const emails = {
  resetCode(c: Ctx, code: string): Email {
    return make(
      `${code} is your Synapse password reset code`,
      [
        `Your code to reset your Synapse password is ${code}.`,
        'Type it on the reset page with your new password. It works for 15 minutes.',
        "If you didn't ask to reset your password, ignore this email: your password stays the same.",
      ],
      null,
      c,
    );
  },

  emailCode(c: Ctx, code: string): Email {
    return make(
      `${code} is your Synapse code`,
      [
        `Your Synapse sign-up code is ${code}.`,
        'Type it on the page you signed up on. It works for 15 minutes.',
        "If you didn't sign up for Synapse, ignore this email.",
      ],
      null,
      c,
    );
  },

  welcome(c: Ctx, name: string | null, workspaceId: string): Email {
    return make(
      'Welcome to Synapse',
      [
        `Hi${name ? ` ${name}` : ''}, welcome to Synapse.`,
        'Your workspace is on the Team plan free for 14 days, no card needed.',
        'Three steps to your first result: connect a GitHub repository, let it scan (a minute or two), then connect Claude, Claude Code or Cursor in Settings → AI agents.',
      ],
      {
        label: 'Connect a repository',
        url: `${c.webUrl}/workspaces/${workspaceId}/repositories`,
      },
      c,
    );
  },

  scanReady(
    c: Ctx,
    repo: string,
    workspaceId: string,
    repositoryId: string,
  ): Email {
    return make(
      `${repo} is mapped`,
      [
        `Synapse finished its first scan of ${repo}. Every file, function and caller is mapped, and the why behind the code is being read from your pull requests now.`,
        'Next: connect your AI tool in Settings → AI agents, so it gets the right files before it codes.',
      ],
      {
        label: 'Open the repository',
        url: `${c.webUrl}/workspaces/${workspaceId}/repositories/${repositoryId}`,
      },
      c,
    );
  },

  scanFailed(
    c: Ctx,
    repo: string,
    reason: string,
    workspaceId: string,
    repositoryId: string,
  ): Email {
    return make(
      `The scan of ${repo} didn't finish`,
      [
        `Synapse couldn't finish scanning ${repo}.`,
        `Reason: ${reason}`,
        "You can start a new scan from the repository page. If it keeps failing, reply to this email and we'll look at it.",
      ],
      {
        label: 'Open the repository',
        url: `${c.webUrl}/workspaces/${workspaceId}/repositories/${repositoryId}`,
      },
      c,
    );
  },

  trialEnding(
    c: Ctx,
    workspace: string,
    workspaceId: string,
    days: number,
  ): Email {
    const when = days <= 1 ? 'tomorrow' : `in ${days} days`;
    return make(
      `Your Synapse trial ends ${when}`,
      [
        `The free Team trial for ${workspace} ends ${when}. After that the workspace moves to Free (1 developer, 1 private repository, 2 public ones with the PR bot, 50 briefs a month) and keeps all its data.`,
        'Just you? Pro is ₹799 a month. A team? Team is ₹699 per developer a month, from 3 developers.',
      ],
      {
        label: 'Choose a plan',
        url: `${c.webUrl}/workspaces/${workspaceId}/settings`,
      },
      c,
    );
  },

  briefsWarning(
    c: Ctx,
    workspace: string,
    workspaceId: string,
    used: number,
    limit: number,
    plan: string,
  ): Email {
    return make(
      `${workspace} has used ${used} of ${limit} briefs this month`,
      [
        `Your ${plan} plan includes ${limit} Synapse briefs a month and ${workspace} has used ${used}.`,
        'When they run out, your AI agent carries on without Synapse until the 1st. Upgrade to keep the briefs coming.',
      ],
      {
        label: 'See plans',
        url: `${c.webUrl}/workspaces/${workspaceId}/settings`,
      },
      c,
    );
  },

  paymentReceipt(
    c: Ctx,
    workspace: string,
    workspaceId: string,
    plan: string,
    amountInr: string,
    paidUntil: string,
    paymentId: string,
  ): Email {
    return make(
      `Payment received: Synapse ${plan}`,
      [
        `Thank you. We received ${amountInr} for the ${plan} plan on ${workspace}.`,
        `Your plan is active until ${paidUntil}. Payment ID: ${paymentId}.`,
        'Razorpay also emails you its own receipt.',
      ],
      {
        label: 'Open Synapse',
        url: `${c.webUrl}/workspaces/${workspaceId}/settings`,
      },
      c,
    );
  },
};
