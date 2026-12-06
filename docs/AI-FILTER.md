# AI content filter

Local development now uses the installed Ollama model through `http://127.0.0.1:11434/api/chat`. No paid provider account was created. Model inference uses local hardware; a deployed server must run its own configured model. See [Ollama chat API](https://docs.ollama.com/api/chat).

Set `AI_FILTER_ENABLED=true` and `AI_MODEL` in private root `.env`, then restart API and worker. The worker checks up to 12 pending videos per cycle. Allow decisions enter the feed; rejected, uncertain, unchecked, malformed and failed responses stay hidden. Demo scenes remain separate. Existing imported videos are checked too. Source-level community removal overrides every AI decision.

Decisions are cached per source video with a metadata fingerprint, model and timestamp. Title or description changes invalidate the prior decision. To deliberately reclassify after model/policy changes, clear the relevant content_checks rows using an operator maintenance workflow; do not modify removal tombstones. This is a metadata classifier, not a guarantee of the spoken/visual content, creator religion, authenticity or theological accuracy. Non-English quality and resistance to metadata instructions still require a representative evaluation before public release.

No profile is automatically trusted based on its name. Each imported video is gated individually; broad profile pre-screening is not implemented. No external AI services receive this metadata in the local path.

## Automatic YouTube discovery

Local discovery is enabled for six multilingual topic queries. Searches find embeddable video results and use the provider-returned channel ID to enroll the source channel. At most two searches run in one worker cycle, with twelve discovery searches per rolling 24 hours. Search cursors persist and subsequent completed traversals alternate relevance/newest ordering. Duplicate source channels are skipped. Queries recur every twelve hours.

Imports and discovery share a persistent 3,000-request rolling 24-hour application budget (maximum configurable cap 5,000); this does not replace Google's account quotas, and provider quota errors retry later. Discovery pauses at 2,000 unclassified videos so the local AI can catch up. Large import histories resume across bounded worker runs. Only AI-allowed metadata enters the live feed; reports override the classifier permanently. This gradually grows coverage and does not guarantee finding all Islamic videos.

Videos now wait as metadata in import_queue before library import. Only an allow decision promotes a candidate into videos. Reject/uncertain decisions retain their fingerprint for deduplication, discard the queued metadata, and do not create a library entry. Changed metadata requires a new check. Startup migrates earlier unapproved library entries to this queue. Source videos are never downloaded or rehosted.
