export interface TrackTransition {
  outgoingSec: number;
  incomingSec: number;
  fadeSec: number;
}

export const trackTransitionKey = (from: string, to: string): string => JSON.stringify([from, to]);

export function validTrackTransition(value: TrackTransition, outgoingDuration: number, incomingDuration: number): boolean {
  return Number.isFinite(value.fadeSec) && value.fadeSec >= 1 && value.fadeSec <= 12
    && Number.isFinite(value.outgoingSec) && value.outgoingSec >= 1 && value.outgoingSec + value.fadeSec <= outgoingDuration
    && Number.isFinite(value.incomingSec) && value.incomingSec >= 0 && value.incomingSec + value.fadeSec + 1 <= incomingDuration;
}
