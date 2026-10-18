import { describe, expect, it } from "vitest";

import {
  claudeAppSteps,
  claudeCodeCommand,
  cursorConfig,
  hookSettings,
  hookSetup,
} from "./api-tokens";

const url = "https://asksynapse.in/api/v1/mcp";

describe("agent setup snippets", () => {
  it("fills the token into every client's setup", () => {
    expect(claudeCodeCommand(url, "syn_x")).toBe(
      `claude mcp add --transport http synapse ${url} --header "Authorization: Bearer syn_x"`,
    );
    expect(JSON.parse(cursorConfig(url, "syn_x"))).toEqual({
      mcpServers: {
        synapse: { url, headers: { Authorization: "Bearer syn_x" } },
      },
    });
    expect(claudeAppSteps(url)).toContain(`URL: ${url}`);
    expect(claudeAppSteps(url)).toContain("sign in to Synapse and click Allow");
  });

  it("sets up the Claude Code brief hook", () => {
    expect(JSON.parse(hookSettings())).toEqual({
      hooks: {
        UserPromptSubmit: [
          {
            hooks: [
              { type: "command", command: "node .claude/synapse-hook.mjs" },
            ],
          },
        ],
      },
    });
    const setup = hookSetup("https://asksynapse.in", "syn_x");
    expect(setup).toContain(
      "curl -o .claude/synapse-hook.mjs https://asksynapse.in/synapse-hook.mjs",
    );
    expect(setup).toContain("setx SYNAPSE_TOKEN syn_x");
  });
});
