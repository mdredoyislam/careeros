# Task: execute APPROVED items only

1. `career.queue_list` status=approved. If empty, stop.
2. For each item (oldest first): `career.can_execute`. If not allowed, skip it (leave approved). Otherwise use
   `career.queue_get` and use the payload EXACTLY as approved — the user may have edited text; do not rewrite it.
   - post: `career.login`, open composer, enter text exactly, attach imagePath via `career.upload_file` if any, publish,
     then capture the post URL.
   - job_application: `career.login`, open jobUrl, start the platform's apply flow, fill fields from the profile and
     payload.answers, paste coverLetter where asked. Attach the CV: click the file/CV upload control (this opens a file
     chooser), then IMMEDIATELY call `browser_file_upload` with paths=[payload.cvPdfPath] (absolute path). Do not leave a
     file chooser open — it blocks every other click. Only if the page has a hidden file input that cannot be clicked,
     use `career.upload_file` instead (and never both). Take a snapshot to confirm the file is attached, then submit and
     confirm the success page/reference number. If an unexpected required field appears whose answer is not in the
     profile or payload, STOP that item and mark failed with the question so the user can add it.
   - profile_update: apply payload.proposed to payload.section, save.
   - engagement: perform the action with payload.text exactly.
3. `career.queue_mark` done (note: URL/confirmation) or failed (note: exact reason). Wait 30–90 s between items.
4. Summarise.
