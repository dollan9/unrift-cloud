# Desktop replay and review receipts

On PostgreSQL, successful cloud-sync POST responses include `receiptVersion:1` and an ordered `mutationReceipts` entry for each submitted change with a clientMutationId. Each entry binds the wire entity type, ID, operation, baseVersion, contentHash and committed serverVersion. Status is accepted, duplicate, or conflict. Conflict also returns conflictId and conflictResolved; even a previously reviewed conflict is **not** an acknowledgment that the upload won.

The workspace transaction saves dispositions and a digest of the submitted operation with the data write. Repeating the same request reuses original conflict IDs and versions. Reusing an ID for different input rejects and rolls back the transaction. Legacy accepted mutation IDs can be recovered when the original native content hash, identity, op and version match. Old accepted IDs without a verifiable content hash fail closed. Clients without IDs have no request-level replay guarantee. File-mode sync does not implement these receipts.

Historical unresolved conflicts that have identical versions, identities and both snapshots remain individually stored, with exact duplicates linked to their first row. No winner is selected. Records with different or uncertain snapshots remain separate for review. Conflict payloads are not included in receipts.

A client must validate the complete set of receipts and persist each rejected local operation into a durable, projection-protected review queue before acknowledging the original outbox batch. If anything is missing or mismatched, retain the batch unchanged. Filesystem/native reconciliation and explicit user resolution are separate from transport acknowledgment.
