import { emails } from './templates';

const ctx = {
  webUrl: 'https://asksynapse.in',
  support: 'support@asksynapse.in',
};

describe('email templates', () => {
  it('every email has a subject, a text version and a link', () => {
    const all = [
      emails.welcome(ctx, 'Asha', 'ws1'),
      emails.scanReady(ctx, 'acme/shop', 'ws1', 'r1'),
      emails.scanFailed(ctx, 'acme/shop', 'Repository is empty.', 'ws1', 'r1'),
      emails.trialEnding(ctx, 'Acme', 'ws1', 3),
      emails.briefsWarning(ctx, 'Acme', 'ws1', 40, 50, 'Free'),
      emails.paymentReceipt(
        ctx,
        'Acme',
        'ws1',
        'Pro',
        '₹799',
        '18 Nov 2026',
        'pay_1',
      ),
    ];
    for (const e of all) {
      expect(e.subject.length).toBeGreaterThan(5);
      expect(e.text).toContain('https://asksynapse.in/workspaces/ws1');
      expect(e.html).toContain('href="https://asksynapse.in/workspaces/ws1');
      expect(e.text).toContain('support@asksynapse.in');
    }
  });

  it('shows the Synapse logo from the website', () => {
    expect(emails.welcome(ctx, null, 'ws1').html).toContain(
      'src="https://asksynapse.in/email-logo.png"',
    );
  });

  it('escapes names in HTML', () => {
    const e = emails.welcome(ctx, '<b>x</b>', 'ws1');
    expect(e.html).not.toContain('<b>x</b>');
    expect(e.html).toContain('&lt;b&gt;x&lt;/b&gt;');
  });

  it('says "tomorrow" on the last day', () => {
    expect(emails.trialEnding(ctx, 'Acme', 'ws1', 1).subject).toBe(
      'Your Synapse trial ends tomorrow',
    );
  });
});
