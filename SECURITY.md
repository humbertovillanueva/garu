# Security

Garu runs on your own computer: the agents, the policy, the logs, the inbox and the sign-ins are files
under `.garu/` in your folder. No account, no cloud, no telemetry. What leaves your machine is what the
model provider receives (the prompt and the tool results of a run) and what a tool server sends where
you pointed it.

## Reporting

Found something? Open a GitHub issue titled "security" with what you found and how to see it, or write
to the address on the author's GitHub profile if it should not be public yet. Expect an answer within
a week.

## What the design counts on

- **The policy decides every tool call.** First matching rule wins; a call no rule matches asks you; a
  tool no rule can ever allow is not shown to the model. The rules see arguments, so an email to the
  wrong address is a different call from one to the right address.
- **Secrets stay in `.env`.** A Garufile names them as `${VAR}`; the model never sees a value, and a
  push to your phone carries the agent, the tool and the reason, never the arguments.
- **The control room signs you in.** A browser on the same computer is let in; anything else needs the
  token in `.garu/ui-token`, over Tailscale or whatever you put in front of it. Garu never opens a port
  to the internet on its own.
- **A sign-in is yours.** Google tokens live in `.garu/auth/`, refreshed by Garu, handed to a local tool
  server as a short-lived access token only; the server never sees the refresh token or the client secret.
- **The sandbox is a choice.** `sandbox:` runs an agent's tool servers inside a Docker container with no
  network unless you say `bridge`.

## What it does not protect against

- The model provider you chose sees what the agents read.
- A tool server you install runs on your machine with your user's rights, outside the sandbox.
- A Garufile you install from someone else is theirs: `garu install` shows what it runs and what it may
  do before it lands; read that.
