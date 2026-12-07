# Task: keep social presence active (drafts only)

1. `career.read_profile`, `career.queue_list` type=engagement status=pending (don't duplicate).
2. For LinkedIn, X and Facebook (`career.login` each): read notifications, comments on the user's posts, pending
   connection requests/messages from recruiters, and a short slice of the feed.
3. Draft at most 10 engagement items total:
   - replies to comments on the user's posts and recruiter messages (polite, specific, truthful),
   - thoughtful comments on 2–4 relevant posts by people in the user's field (add value, no generic "Great post!"),
   - accepting relevant connection requests / following relevant developers or companies from target list.
   Likes may be drafted in a batch item (payload.targets = [urls]).
4. `career.queue_add` type=engagement payload { action, targetUrl, text?, context } with dedupeKey = action+targetUrl.
