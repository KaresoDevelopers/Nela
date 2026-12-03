# NELA

NELA is a personal assistant written in Python with an installable web app. The web app is designed for cloud-first storage through Supabase, with a capped browser cache for offline access. Ollama on this computer powers local AI replies. The command-line assistant continues to store its own data in SQLite.

## What works in this stage

- Local text chat through Ollama
- Installable NELA web app with an offline-cached interface
- Supabase account storage for chats, web-search history, notes, and reminders after the project is configured and the user signs in
- A compact IndexedDB cache (latest 20 messages, 10 notes, and pending reminders) for offline use
- Offline edits queued on the device and synchronized after connectivity returns
- Browser voice dictation and continuous English transcription when supported by the browser
- One-click transcript handoff to NELA for organized study notes
- Save assistant responses directly into Notes
- Browser reminders while the app is open, with optional browser notification permission
- Local chat with opt-in `/online` web search on the laptop
- Hosted web search with source links after sign-in (no AI model runs on the hosted page)
- Chat history that remains available after restarting NELA
- Keyword search across chats, notes, and profile memories
- Saved notes, with relevant keyword matches added to NELA's context
- Local reminders that notify in the terminal while NELA is running; overdue reminders appear when NELA is started again
- Profile memories that are injected into chat context

Search across saved NELA data is keyword-based. Regular chat uses Ollama on this computer and works offline. The web app searches public sites through DuckDuckGo and falls back to Wikipedia search when DuckDuckGo is unavailable; results are excerpts and links, not a model-generated conversational answer. Configure cloud sign-in in the app first; until connected, online search and cloud sync are unavailable. The app keeps a limited device cache for offline access. Public pages that require sign-in or JavaScript may not work, and private social-media APIs are not connected. Browser speech recognition may require an internet connection. Browser reminders only alert while the app is open. The current interface does not yet read phone notifications, send messages, connect to calendars or Notion, or pair with the pendant. Those features need an Android app and explicit phone permissions.

## Cloud storage

The web app syncs chats, web-search prompts and answers, notes, and reminders to Supabase after sign-in. Row-level security restricts records to their owner. When internet returns while NELA is open, it retries pending sync, uploads records in small batches, then clears older local copies. The offline cache keeps the latest 20 messages, 10 notes, and pending reminders; the full history remains in Supabase. The existing Nova project URL and browser-safe publishable key are preconfigured in the web app.

The hosted `nela-search` Supabase Edge Function serves web searches from the hosted app; on the laptop, prefix a prompt with `/online` to search. It returns search excerpts and source links rather than a model-generated answer. DuckDuckGo is the primary source, with Wikipedia search as a fallback when DuckDuckGo is unavailable. Regular AI replies use Ollama on the laptop. GitHub Pages publishes the `web` folder at `https://karesodevelopers.github.io/Nela/`; the page can be opened on a phone, and signed-in web searches and cloud storage work from there. Add that URL to Supabase Auth's allowed redirect URLs before email sign-in. Local Ollama replies still require NELA to run on the laptop. Supabase does not host this website or run your Ollama model. Only use a publishable key in the browser; never use a service-role or secret key.

Free cloud tiers have limits and may not support high usage indefinitely. A subscription-free product can instead rely on local processing, costs covered in the one-time hardware price, customer-owned infrastructure, or optional cloud features.

## Requirements

- Python 3.10 or newer
- Ollama installed and running
- A local Ollama model; the default is `llama3.2:3b`

## Start NELA

For the browser app on Windows, double-click `Start NELA.bat`. It starts the local server and opens NELA in your default browser. Keep the server window open while using the app.

To start it manually, open a terminal in this project folder and run `python server.py`. Then open [http://127.0.0.1:8766](http://127.0.0.1:8766) in your normal laptop browser. The server binds to this computer only; the in-app preview browser may not be able to reach your computer's localhost.

For the command-line assistant, download the default model with `ollama pull llama3.2:3b`, then run `python main.py`.

To open the browser app, keep Ollama running and start `python server.py` from this project folder. Then open [http://127.0.0.1:8766](http://127.0.0.1:8766) in Chrome or Edge and use the browser install control. The server binds to this computer only; this first installable build targets that computer browser profile, not a phone installation.

Set the `NELA_MODEL` environment variable before starting if you want to use another local model. The app sends chat requests to Ollama at `127.0.0.1` on this computer.

## Commands

- `/note <text>` saves a note.
- `/notes [keywords]` lists notes or filters them by a phrase.
- `/delete-note <id>` deletes a note.
- `/history [keywords]` shows recent chat history or searches it by a phrase.
- `/search <keywords>` searches chats, notes, and profile memories.
- `/online <question>` searches the public web and answers with source links; requires an internet connection.
- `/open <public URL>` reads and summarizes a public web page; login-only or script-rendered content may not work.
- `/clear-history` clears chat history after you type `CLEAR` to confirm.
- `/remind YYYY-MM-DD HH:MM | reminder text` schedules a local reminder in your computer's local time zone.
- `/reminders` lists pending reminders.
- `/done <id>` marks a reminder complete.
- `/delete-reminder <id>` deletes a reminder.
- `/remember <text>` saves a profile memory.
- `/memories` lists profile memories.
- `/forget <id>` deletes one profile memory.
- `/reset` deletes profile memories only; it keeps chats, notes, and reminders.
- `/help` shows the commands, and `/quit` exits NELA.

The command-line assistant stores data in the project SQLite database. The web app uses Supabase as its main store after it is connected and keeps a limited IndexedDB cache on each device. The original SQLite database remains available for the CLI.


