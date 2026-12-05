# garu-mcp-google

Gmail and Google Calendar for Garu agents, through Google's regular APIs. One server, two modes:

```
node packages/mcp-google/dist/index.js calendar   list_calendars, list_events, get_event
node packages/mcp-google/dist/index.js gmail      search_threads, get_thread, list_labels, list_drafts,
                                                   label_thread, create_draft
```

It holds no credentials. The Garufile marks the server `auth: oauth` with your own Google client and the
scopes it needs; Garu signs in once (`garu auth`, or "Sign in" on the agent's page) and starts the server with
a short-lived access token in `GARU_OAUTH_ACCESS_TOKEN`, renewed mid-run when it is about to run out. The
server never sees the refresh token or the client secret.

Every tool reads, except two: `label_thread` files a thread under labels and `create_draft` saves a draft. There
is no tool that sends mail, deletes anything or changes an event, so no policy can allow it. What the agent may
ask for is its policy's call; what the token may do at all, the scopes'.

The setup (the Google Cloud project, the OAuth client, why it stays in Testing and the sign-in ends every seven
days) is in [docs/google.md](../../docs/google.md). Tomay and Bea run on it.
