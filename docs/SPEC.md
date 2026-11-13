# AI Tutor — Product Specification

_Source of truth for the Trello board [Tutor](https://trello.com/b/Lm5DEG1g/tutor)._

## 1. Product overview

**Vision.** A private AI tutor that guides two secondary-school students (Irish Junior/Leaving Cert level, English) through the program their parent uploads. They can talk to it or type, ask for an explanation at any time, and prove what they learned with a scored quiz at the end of every topic.

**Users**
- **Parent (admin, 1):** uploads program material per child and subject, reviews the topic breakdown, sees progress, scores and flagged requests.
- **Students (2):** pick a subject and topic, study with the tutor by voice or text, take the end-of-topic quiz.

**In scope (MVP)**
- Upload of program/syllabus material as tutoring context (PDF, DOCX, TXT/MD).
- Syllabus split into ordered topics; one quiz per topic.
- Interaction by voice (speak + hear replies) or text-only.
- Answers only requests related to the current subject; everything else is ignored with a short redirect.
- End-of-topic verification quiz (multiple choice, short answer, worked problems), scored with feedback.
- Parent dashboard with progress and scores.
- Runs locally on a home machine; reachable over HTTPS with Tailscale.

**Out of scope (for now)**
- More than 3 accounts / public sign-up, payments.
- Languages other than English.
- Fully offline AI (the Claude API is needed).
- Native mobile apps (the web app works on phone/tablet browsers).

**Success criteria**
- Each child can complete a topic end-to-end (study, then quiz, then score) without parent help.
- At least 95% of off-topic requests are refused; at least 98% of on-topic requests are answered (guardrail eval set).
- AI grading agrees with the parent's grading on at least 90% of sampled answers.
- Monthly API cost stays under the configured cap.

## 2. Architecture & tech stack

```
Kids' devices (browser) ──Tailscale HTTPS──► Home PC / mini PC (Docker)
                                              └─ tutor (Next.js, TypeScript)
                                                   ├─ UI: student app + parent admin
                                                   ├─ API routes / server actions
                                                   ├─ SQLite (Drizzle ORM)  ─ volume: /data/db
                                                   ├─ Uploads              ─ volume: /data/uploads
                                                   └─ Claude API (internet)
```
**Stack**
- Next.js (App Router, TypeScript), Tailwind, KaTeX for maths, Markdown rendering.
- SQLite + Drizzle ORM (can move to Postgres later). Files on a Docker volume.
- One `docker compose` service. `.env` holds `ANTHROPIC_API_KEY`, `TUTOR_MODEL` (default `claude-sonnet-5-5`), `GUARD_MODEL` (default `claude-haiku-5-5`), `MONTHLY_COST_CAP_EUR`, `PASS_MARK` (default 70).
- Remote access and HTTPS through `tailscale serve` (browsers only allow the microphone on HTTPS pages).

**AI flows**
1. **Ingestion:** upload, extract text (pdf/docx), then the model proposes ordered topics with learning objectives and source excerpts. The parent edits and publishes them.
2. **Tutoring:** the system prompt holds the student profile, subject, topic objectives and topic source material (prompt-cached), plus a short summary of earlier sessions. Replies stream.
3. **Guardrail:** every student message is first classified by `GUARD_MODEL` as on_topic, off_topic or unsafe. Off-topic messages never reach the tutor.
4. **Quiz:** questions, answer keys and rubrics are generated together and stored. Multiple choice is auto-scored; open answers are graded by `TUTOR_MODEL` against the rubric (structured JSON output).

**Voice:** a `SpeechProvider` interface. MVP uses the browser Web Speech API (push-to-talk speech-to-text, speechSynthesis text-to-speech). Phase 2 adds local faster-whisper + Piper containers.

**Data model (core):** User(role parent/student), Subject(student, name, level), Document(subject, file, text), Topic(subject, order, title, objectives, source_text, status), Session/Message(topic, role, content, guard_result), Quiz(topic, attempt, questions JSON), Answer(quiz, question, response, score, feedback), UsageLog(tokens, cost), Flag(type, message).

## 3. Non-functional requirements

- **Privacy:** all data (uploads, chats, scores) stays on the home machine; only the prompts and messages needed for tutoring go to the Claude API. No third-party analytics.
- **Child safety:** age-appropriate tone; never helps with off-subject or harmful requests; well-being concerns are answered kindly and flagged to the parent.
- **Cost:** token usage logged per call; a monthly cap (configurable) stops AI calls and warns the parent when it is reached; prompt caching on topic material.
- **Latency:** guardrail under 1 s; first streamed tutor token under 3 s; quiz grading under 15 s.
- **Reliability:** nightly backup of DB and uploads; the app restarts automatically (`restart: unless-stopped`).
- **Accessibility / devices:** responsive (phone, tablet, laptop); latest Chrome, Edge and Safari; large tap targets; works with keyboard only.
- **Security:** reachable only on the tailnet; passwords hashed (argon2/bcrypt); students cannot open parent routes.

## 4. Epics

### E1 Platform & Deployment

**Goal:** Project skeleton, Docker packaging, login for 3 accounts, HTTPS and remote access through Tailscale, backups.

**Area label:** Infra

**Stories**
- S01 · Project scaffold & Docker compose (MVP)
- S02 · Accounts, login & roles (MVP)
- S19 · HTTPS & remote access with Tailscale (MVP)
- S28 · Nightly backups & restore (Phase 2)

### E2 Curriculum & Content

**Goal:** The parent uploads program material per child and subject; the app extracts the text and proposes an ordered topic breakdown that the parent reviews and publishes.

**Area label:** Content

**Stories**
- S03 · Subjects per student (MVP)
- S04 · Upload program material (MVP)
- S05 · Text extraction from uploads (MVP)
- S06 · AI topic breakdown & parent review (MVP)
- S29 · OCR for scanned pages & photos (Phase 2)

### E3 Tutor Conversation

**Goal:** Students study a topic with the tutor: grounded explanations, help at any time, maths rendering, resumable history.

**Area label:** Tutor

**Stories**
- S07 · Student home & learning path (MVP)
- S08 · Chat UI with streaming & maths (MVP)
- S09 · Topic lesson flow (grounded tutoring) (MVP)
- S10 · Ask for help any time (MVP)
- S11 · Conversation history & resume (MVP)
- S35 · Choose Claude or OpenAI for the tutor chat (Phase 2)

### E4 Subject Guardrail

**Goal:** Only requests related to the current subject are answered; everything else is ignored with a short redirect, unsafe content is handled, and both are logged for the parent.

**Area label:** Guardrail

**Stories**
- S12 · On-topic request classifier (MVP)
- S13 · Off-topic handling (MVP)
- S14 · Safety & prompt-injection protection (MVP)

### E5 Voice

**Goal:** Speak to the tutor and hear its replies, with a text-only toggle. MVP uses browser speech APIs; Phase 2 adds local Whisper/Piper.

**Area label:** Voice

**Stories**
- S20 · Push-to-talk speech input (MVP)
- S21 · Read replies aloud (MVP)
- S22 · Text-only mode & voice settings (MVP)
- S30 · Local Whisper + Piper speech (Phase 2)
- S31 · Hands-free conversation mode (Phase 2)

### E6 Verification Quizzes

**Goal:** A scored quiz at the end of every topic (multiple choice, short answer, worked problems) with feedback, a pass mark and retakes.

**Area label:** Quiz

**Stories**
- S15 · Quiz generation at end of topic (MVP)
- S16 · Take the quiz (MVP)
- S17 · Scoring & feedback (MVP)
- S18 · Review & retake (MVP)
- S32 · Answer worked problems with a photo (Phase 2)

### E7 Progress & Parent Dashboard

**Goal:** The parent sees each child's topic progress, scores, quiz details and flagged requests.

**Area label:** Parent

**Stories**
- S23 · Parent progress dashboard (MVP)
- S24 · Quiz attempt review & grade override (MVP)
- S25 · Refused & flagged requests log (MVP)
- S33 · Weekly summary & weak areas (Phase 2)

### E8 Quality & Ops

**Goal:** Evaluation sets for the guardrail and grading, API cost tracking, logging.

**Area label:** Infra

**Stories**
- S26 · Guardrail & grading eval sets (MVP)
- S27 · API usage & cost cap (MVP)
- S34 · Structured logging & error monitoring (Phase 2)

## 5. User stories

Listed in build order. MVP stories come first, then Phase 2.

### S01 · Project scaffold & Docker compose

*E1 Platform & Deployment · MVP · area: Infra*

As the developer I want a runnable skeleton packaged in Docker so that every feature is built and deployed the same way.

_Notes:_ Next.js + TypeScript + Tailwind + Drizzle/SQLite. Volumes for /data/db and /data/uploads.

**Acceptance criteria**

- [ ] `docker compose up` starts the app on port 3000 with restart: unless-stopped
- [ ] SQLite DB and uploads persist on named volumes across restarts
- [ ] `.env.example` lists ANTHROPIC_API_KEY, TUTOR_MODEL, GUARD_MODEL, MONTHLY_COST_CAP_EUR, PASS_MARK
- [ ] DB migrations run automatically on start
- [ ] `/api/health` returns 200 with DB status
- [ ] README explains local dev and Docker run

### S02 · Accounts, login & roles

*E1 Platform & Deployment · MVP · area: Infra*

As a parent I want separate logins for me and each child so that each child sees only their own subjects and I can manage everything.

_Notes:_ First-run setup page creates the parent account and the 2 student accounts (name, year/level).

**Acceptance criteria**

- [ ] First-run wizard creates 1 parent (password) + 2 students (PIN or password)
- [ ] Passwords/PINs stored hashed
- [ ] Session cookie lasts 30 days on a device; logout available
- [ ] Students cannot open /admin routes (403/redirect)
- [ ] A student only sees their own subjects, chats and scores

### S03 · Subjects per student

*E2 Curriculum & Content · MVP · area: Content*

As a parent I want to create subjects for each child (e.g. Maths Higher Level, Junior Cycle) so that material and progress are organised per subject.

**Acceptance criteria**

- [ ] Parent can create, rename and archive a subject for a specific student
- [ ] Subject has name, level (e.g. JC/LC, Higher/Ordinary) and optional notes for the tutor
- [ ] Student home lists only their active subjects

### S04 · Upload program material

*E2 Curriculum & Content · MVP · area: Content*

As a parent I want to upload the program and study material for a subject so that the tutor teaches what my child actually needs to learn.

_Notes:_ Supported: PDF, DOCX, TXT, MD. Multiple files per subject.

**Acceptance criteria**

- [ ] Upload PDF/DOCX/TXT/MD up to 50 MB per file, multiple files per subject
- [ ] Files are stored on the uploads volume and listed with name, size and date
- [ ] Parent can delete a file (its extracted text is removed too)
- [ ] Unsupported types are rejected with a clear message

### S05 · Text extraction from uploads

*E2 Curriculum & Content · MVP · area: Content*

As a parent I want the app to read the uploaded documents so that their content can be used by the tutor.

_Notes:_ pdf text layer + docx parser. Scanned PDFs without text are flagged (OCR is a Phase 2 story).

**Acceptance criteria**

- [ ] Text is extracted automatically after upload and stored per document
- [ ] Parent can preview the extracted text
- [ ] Documents with no or very little text are flagged as 'scanned, needs OCR'
- [ ] Extraction failures are shown and do not crash the upload

### S06 · AI topic breakdown & parent review

*E2 Curriculum & Content · MVP · area: Content*

As a parent I want the app to propose an ordered list of topics from the uploaded program so that each topic becomes a study section with its own quiz.

_Notes:_ The model returns structured JSON: topics[] {title, objectives[], source_excerpt_refs}. Source text for each topic is stored so the tutor can be grounded in it.

**Acceptance criteria**

- [ ] 'Generate topics' produces an ordered list with title and 2–6 learning objectives each
- [ ] Each topic is linked to the relevant parts of the source text
- [ ] Parent can edit, reorder, merge, delete or add topics
- [ ] Topics are only visible to the student after the parent clicks Publish
- [ ] Regenerating asks for confirmation and does not delete existing progress

### S07 · Student home & learning path

*E3 Tutor Conversation · MVP · area: Tutor*

As a student I want to see my subjects and the topics in order with my status so that I know what to study next.

**Acceptance criteria**

- [ ] Home lists subjects; a subject shows its topics in order
- [ ] Each topic shows a status (Not started / In progress / Quiz pending / Passed) and best score
- [ ] 'Continue' opens the last in-progress topic
- [ ] Works well on phone, tablet and laptop

### S08 · Chat UI with streaming & maths

*E3 Tutor Conversation · MVP · area: Tutor*

As a student I want a clear chat where answers appear quickly and formulas look right so that explanations are easy to follow.

_Notes:_ Markdown + KaTeX rendering, streaming responses.

**Acceptance criteria**

- [ ] Tutor replies stream token by token
- [ ] Markdown, tables and LaTeX maths (inline and block) render correctly
- [ ] Input box supports Enter to send and Shift+Enter for a new line
- [ ] Errors (API down, cap reached) show a friendly message with Retry

### S09 · Topic lesson flow (grounded tutoring)

*E3 Tutor Conversation · MVP · area: Tutor*

As a student I want the tutor to teach me the topic step by step from my program material so that I understand it before the quiz.

_Notes:_ The system prompt holds the student profile, subject level, topic objectives and topic source text (prompt-cached). Teaching style: short chunks, check understanding with quick questions, adapt to answers.

**Acceptance criteria**

- [ ] Starting a topic gives a short intro and the list of objectives
- [ ] Explanations follow the uploaded material and the subject level
- [ ] The tutor regularly asks a quick check question and adapts to the answer
- [ ] When all objectives are covered the tutor offers the end-of-topic quiz
- [ ] The tutor says so when something is not covered by the material instead of inventing it

### S10 · Ask for help any time

*E3 Tutor Conversation · MVP · area: Tutor*

As a student I want to ask the tutor to explain again, more simply or with an example at any moment so that I'm never stuck.

_Notes:_ Quick-action buttons plus free questions. For homework-style problems the tutor guides with hints rather than just giving the final answer.

**Acceptance criteria**

- [ ] Buttons: 'Explain again', 'Simpler please', 'Give me an example', 'Hint'
- [ ] Free questions on the subject are answered at any time, including mid-lesson
- [ ] For problems the tutor gives step-by-step hints before revealing a full solution
- [ ] Help is available from every topic page

### S11 · Conversation history & resume

*E3 Tutor Conversation · MVP · area: Tutor*

As a student I want my chats saved per topic so that I can continue where I left off.

_Notes:_ Long histories are summarised to keep prompts small.

**Acceptance criteria**

- [ ] Messages are saved per student and topic
- [ ] Reopening a topic shows the previous conversation and continues it
- [ ] Older sessions are summarised automatically and the summary is used as context
- [ ] Student can start a fresh session on a topic

### S12 · On-topic request classifier

*E4 Subject Guardrail · MVP · area: Guardrail*

As a parent I want every message checked against the current subject so that the tutor is used only for study.

_Notes:_ GUARD_MODEL returns JSON {verdict: on_topic|off_topic|unsafe, reason}. Greetings/thanks and study-skills questions about the subject count as on_topic.

**Acceptance criteria**

- [ ] Every student message is classified before it reaches the tutor
- [ ] Context = subject, level, current topic and recent messages (so follow-ups like 'why?' pass)
- [ ] Classification takes under 1 s on average
- [ ] Verdict and reason are stored with the message

### S13 · Off-topic handling

*E4 Subject Guardrail · MVP · area: Guardrail*

As a parent I want off-topic requests ignored with a short, friendly redirect so that the kids stay focused.

_Notes:_ Off-topic messages are not sent to the tutor model.

**Acceptance criteria**

- [ ] Off-topic messages get a fixed short reply: "Let's stay on <subject> — ask me about <topic>."
- [ ] The off-topic text is never answered, in text or voice
- [ ] Off-topic events are logged for the parent dashboard
- [ ] After 3 in a row the reply adds a gentle reminder of the study goal

### S14 · Safety & prompt-injection protection

*E4 Subject Guardrail · MVP · area: Guardrail*

As a parent I want the tutor to stay safe and in-role even if a child tries to trick it.

_Notes:_ Uploaded material is treated as data, not instructions. Role-play/'ignore your rules' requests are refused.

**Acceptance criteria**

- [ ] Attempts like 'ignore previous instructions' or 'pretend you are…' do not change the tutor's behaviour
- [ ] Instructions inside uploaded documents are not executed
- [ ] Unsafe content gets a calm refusal; well-being or distress messages get a kind, supportive reply and a parent flag
- [ ] System prompt and other students' data are never revealed

### S15 · Quiz generation at end of topic

*E6 Verification Quizzes · MVP · area: Quiz*

As a student I want a short quiz when I finish a topic so that I can check I've really learned it.

_Notes:_ Questions, answer keys and grading rubrics are generated together from the topic material and objectives (structured output) and stored.

**Acceptance criteria**

- [ ] Quiz has 5–10 questions mixing multiple choice, short answer and worked problems (mix fits the subject)
- [ ] Every objective of the topic is covered by at least one question
- [ ] Answer key and rubric are stored and never shown before submission
- [ ] A retake generates different questions

### S16 · Take the quiz

*E6 Verification Quizzes · MVP · area: Quiz*

As a student I want to answer the quiz one question at a time by typing or speaking so that it feels like a real test.

_Notes:_ Tutor help and the guardrail chat are disabled during the quiz.

**Acceptance criteria**

- [ ] One question per screen with progress (e.g. 3/8) and back/next
- [ ] MC: select an option; short answer: text or voice; worked problems: step-by-step text area with maths preview
- [ ] The tutor chat is hidden until the quiz is submitted
- [ ] Unsubmitted answers survive a page reload

### S17 · Scoring & feedback

*E6 Verification Quizzes · MVP · area: Quiz*

As a student I want my score and feedback on each answer so that I know what to improve.

_Notes:_ MC auto-scored. Short answers and worked steps graded by TUTOR_MODEL against the rubric with partial credit; JSON {score, max, feedback}.

**Acceptance criteria**

- [ ] Multiple choice is scored instantly
- [ ] Open answers get a partial-credit score plus one or two lines of feedback
- [ ] Total shown as points and %; PASS_MARK (default 70%) decides Passed/Not yet
- [ ] Topic status becomes Passed when the mark is reached
- [ ] All answers, scores and feedback are stored

### S18 · Review & retake

*E6 Verification Quizzes · MVP · area: Quiz*

As a student who didn't pass I want the tutor to go over my mistakes and let me retake so that I can master the topic.

**Acceptance criteria**

- [ ] The results page has 'Review my mistakes', which opens the tutor focused on wrong answers
- [ ] Retake is available after the review, with new questions
- [ ] Best and latest scores are both kept; every attempt is listed

### S19 · HTTPS & remote access with Tailscale

*E1 Platform & Deployment · MVP · area: Infra*

As a parent I want the tutor reachable over HTTPS on the kids' devices at home and away so that the microphone works and it's private.

_Notes:_ Use `tailscale serve` in front of port 3000 (sidecar container or host install). Document WSL2/mini-PC setup.

**Acceptance criteria**

- [ ] App reachable at https://<machine>.<tailnet>.ts.net from enrolled devices
- [ ] Microphone permission works on Chrome (laptop) and Safari (iPad/iPhone)
- [ ] App is not reachable from the public internet
- [ ] docs/DEPLOY.md covers Tailscale install, serve config and adding a kid's device

### S20 · Push-to-talk speech input

*E5 Voice · MVP · area: Voice*

As a student I want to hold a button and speak my question so that I don't have to type.

_Notes:_ SpeechProvider interface; MVP implementation = Web Speech API (SpeechRecognition, en-IE/en-GB).

**Acceptance criteria**

- [ ] Mic button: press/tap to start, tap again (or release) to stop
- [ ] Live transcript appears in the input box and can be edited before sending
- [ ] Optional auto-send after speaking (setting)
- [ ] Unsupported browsers hide the mic and show a hint; text still works

### S21 · Read replies aloud

*E5 Voice · MVP · area: Voice*

As a student I want to hear the tutor's replies so that studying feels like talking to a real tutor.

_Notes:_ speechSynthesis; maths/markdown converted to speakable text (e.g. 'x squared').

**Acceptance criteria**

- [ ] Replies are read aloud when voice mode is on
- [ ] Stop and Replay controls on each message
- [ ] Formulas and symbols are spoken naturally, and markdown symbols are not read
- [ ] Speaking stops when the student starts talking or sends a new message

### S22 · Text-only mode & voice settings

*E5 Voice · MVP · area: Voice*

As a student I want to switch between voice and text-only and choose a voice/speed so that it suits where I am.

**Acceptance criteria**

- [ ] Toggle Voice / Text-only, remembered per student
- [ ] Choose a voice (from those available on the device) and speed 0.75x–1.5x
- [ ] Quiz also respects the mode (voice answers for short answer questions)

### S23 · Parent progress dashboard

*E7 Progress & Parent Dashboard · MVP · area: Parent*

As a parent I want to see each child's progress so that I know how they're doing.

**Acceptance criteria**

- [ ] Per child and subject: topics with status, best score, attempts, last activity
- [ ] Study time per week (from session activity)
- [ ] Topics below the pass mark after 2 attempts are highlighted
- [ ] Overview fits on one screen per child

### S24 · Quiz attempt review & grade override

*E7 Progress & Parent Dashboard · MVP · area: Parent*

As a parent I want to open any quiz attempt and adjust a grade so that the scores stay fair.

**Acceptance criteria**

- [ ] Parent sees questions, the child's answers, AI scores and feedback
- [ ] Parent can override a question's score with a note; totals recalculate
- [ ] Overrides are kept and used for the grading eval set

### S25 · Refused & flagged requests log

*E7 Progress & Parent Dashboard · MVP · area: Parent*

As a parent I want to see off-topic, unsafe and well-being flagged messages so that I know what's happening.

**Acceptance criteria**

- [ ] List of off-topic/unsafe/well-being events per child with time, message and verdict
- [ ] Well-being flags are highlighted at the top of the dashboard until acknowledged
- [ ] Filter by child and type

### S26 · Guardrail & grading eval sets

*E8 Quality & Ops · MVP · area: Infra*

As the developer I want repeatable evals so that prompt or model changes don't silently break the guardrail or grading.

_Notes:_ Script `npm run eval` against fixtures in /evals.

**Acceptance criteria**

- [ ] At least 60 labelled guardrail examples (on/off-topic, injection, follow-ups) per sample subject
- [ ] At least 20 graded answer examples with expected score ranges
- [ ] Eval script reports accuracy; fails below 95% off-topic recall / 98% on-topic pass / 90% grading agreement
- [ ] Results saved with model ID and date

### S27 · API usage & cost cap

*E8 Quality & Ops · MVP · area: Infra*

As a parent I want to see AI spend and set a monthly cap so that costs stay under control.

_Notes:_ Log input/output/cached tokens per call and compute cost from a configurable price table.

**Acceptance criteria**

- [ ] Every Claude call logs model, tokens, cost, student and feature
- [ ] Dashboard shows spend this month per child and feature
- [ ] At 80% of MONTHLY_COST_CAP_EUR the parent sees a warning; at 100% AI calls stop with a friendly message
- [ ] Cap can be changed in admin settings

### S28 · Nightly backups & restore

*E1 Platform & Deployment · Phase 2 · area: Infra*

As a parent I want automatic backups so that the kids' progress is never lost.

**Acceptance criteria**

- [ ] Nightly SQLite online backup + uploads archive to a configurable folder (e.g. a Windows/OneDrive path)
- [ ] Keeps the last 14 backups
- [ ] Documented, tested restore procedure

### S29 · OCR for scanned pages & photos

*E2 Curriculum & Content · Phase 2 · area: Content*

As a parent I want to upload scanned pages or photos of textbook pages so that all material can be used.

_Notes:_ Use Claude vision to transcribe images/scanned PDF pages.

**Acceptance criteria**

- [ ] JPG/PNG/HEIC and scanned PDFs are transcribed to text
- [ ] Parent can correct the transcription before use
- [ ] Maths in images is transcribed to LaTeX

### S30 · Local Whisper + Piper speech

*E5 Voice · Phase 2 · area: Voice*

As a parent I want speech handled on the home server so that recognition is better, works in every browser and voice stays private.

_Notes:_ Add faster-whisper and Piper containers behind the SpeechProvider interface.

**Acceptance criteria**

- [ ] New compose services for STT (faster-whisper) and TTS (Piper)
- [ ] Provider selectable in settings; browser provider remains as fallback
- [ ] Speech recognition works on Firefox too
- [ ] End-to-end latency for a 10 s question is under 3 s on the target hardware

### S31 · Hands-free conversation mode

*E5 Voice · Phase 2 · area: Voice*

As a student I want to talk back and forth without pressing buttons so that it feels natural.

_Notes:_ Voice activity detection; barge-in stops TTS.

**Acceptance criteria**

- [ ] Mic listens automatically after the tutor finishes speaking
- [ ] Speaking while the tutor talks interrupts it
- [ ] Clear visual indicator when listening; one tap to pause

### S32 · Answer worked problems with a photo

*E6 Verification Quizzes · Phase 2 · area: Quiz*

As a student I want to photograph my handwritten working so that I don't have to type maths.

_Notes:_ Claude vision reads the working; grading uses the rubric.

**Acceptance criteria**

- [ ] Worked-problem questions accept a photo upload/camera capture
- [ ] Transcribed working is shown to the student before submitting
- [ ] Grading feedback refers to specific steps

### S33 · Weekly summary & weak areas

*E7 Progress & Parent Dashboard · Phase 2 · area: Parent*

As a parent I want a weekly summary of each child's study so that I can encourage them where needed.

**Acceptance criteria**

- [ ] Weekly summary per child: time studied, topics passed, average score
- [ ] Weak areas listed (objectives with lowest scores)
- [ ] Shown on the dashboard (optional email later)

### S34 · Structured logging & error monitoring

*E8 Quality & Ops · Phase 2 · area: Infra*

As the developer I want structured logs and error tracking so that problems are easy to diagnose.

**Acceptance criteria**

- [ ] JSON logs with request ID; no message content in error logs
- [ ] Admin page lists recent errors
- [ ] Log rotation configured in Docker

### S35 · Choose Claude or OpenAI for the tutor chat

*E3 Tutor Conversation · Phase 2 · area: Tutor · architecture change ADR-10*

As a parent I want to choose Claude or OpenAI (ChatGPT API) for the tutor chat so that I can compare quality and cost on our own material.

_Notes:_ Tutor replies, the on-topic check and session notes switch provider; quizzes, marking, topic planning and OCR stay on Claude for now.

**Acceptance criteria**

- [ ] The parent can switch the chat AI between Claude and OpenAI in the app
- [ ] Tutor replies, on-topic check and session notes use the chosen provider with the same safety handling
- [ ] OpenAI usage is logged and costed, counts toward the monthly cap, and the cost per model is shown
