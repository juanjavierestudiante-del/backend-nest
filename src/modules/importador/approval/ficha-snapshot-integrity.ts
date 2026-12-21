import type { FichaSnapshot, StructuredProposal } from '../importador.types.js';
import { computeStructuredProposalFingerprint } from '../images/ficha-fingerprint.js';
import { PROPOSAL_SCHEMA_VERSION } from '../proposals/proposal.utils.js';

const FINGERPRINT_PATTERN = /^sha256:[0-9a-f]{64}$/;

/**
 * Canonical structural and fingerprint integrity rules for an approved ficha
 * snapshot. Shared by FichaApprovalService and ImportadorDraftStore so backup
 * rotation does not accept snapshots that the approval service rejects.
 */
export function isFichaSnapshotIntegrityValid(snapshot: unknown): snapshot is FichaSnapshot {
  try {
    if (snapshot === null || typeof snapshot !== 'object' || Array.isArray(snapshot)) {
      return false;
    }
    const candidate = snapshot as Record<string, unknown>;
    if (candidate.status !== 'approved') return false;
    if (typeof candidate.id !== 'string' || candidate.id.trim().length === 0) return false;
    if (
      typeof candidate.preparationId !== 'string' ||
      candidate.preparationId.trim().length === 0
    ) {
      return false;
    }
    if (
      typeof candidate.version !== 'number' ||
      !Number.isInteger(candidate.version) ||
      candidate.version < 1
    ) {
      return false;
    }
    if (
      typeof candidate.fingerprint !== 'string' ||
      !FINGERPRINT_PATTERN.test(candidate.fingerprint)
    ) {
      return false;
    }
    if (
      typeof candidate.createdAt !== 'string' ||
      candidate.createdAt.trim().length === 0
    ) {
      return false;
    }
    const approvedBy = candidate.approvedBy;
    if (
      approvedBy === null ||
      typeof approvedBy !== 'object' ||
      Array.isArray(approvedBy)
    ) {
      return false;
    }
    const actor = approvedBy as Record<string, unknown>;
    if (
      typeof actor.idUsuario !== 'number' ||
      !Number.isInteger(actor.idUsuario) ||
      typeof actor.email !== 'string' ||
      actor.email.trim().length === 0
    ) {
      return false;
    }
    const ficha = candidate.ficha;
    if (ficha === null || typeof ficha !== 'object' || Array.isArray(ficha)) {
      return false;
    }
    if ((ficha as { schemaVersion?: unknown }).schemaVersion !== PROPOSAL_SCHEMA_VERSION) {
      return false;
    }
    return (
      computeStructuredProposalFingerprint(ficha as StructuredProposal) ===
      candidate.fingerprint
    );
  } catch {
    return false;
  }
}
