// Requirement: a circuit breaker starts CLOSED with a failure count of 0. In CLOSED, fail adds 1 to the count,
// and the third fail in a row opens it. success in CLOSED sets the count to 0. In OPEN, fail and success are
// refused with error:open, and reset gives HALF_OPEN. In HALF_OPEN, success gives CLOSED/0 and fail gives OPEN.
// reset is allowed only in OPEN, else error:transition. An unknown event gives error:unknown-event.
// config is a reachable configuration. toInput replays the events that reach it, then sends the event.
// Both fields have "invalid": []. config exists only in the test, and the unknown event timeout is a named rejection.

const PREFIX = {
  'CLOSED/0': [],
  'CLOSED/2 via fail, fail': ['fail', 'fail'],
  OPEN: ['fail', 'fail', 'fail'],
  HALF_OPEN: ['fail', 'fail', 'fail', 'reset'],
};

export function toInput({config, event}) {
  return {events: [...PREFIX[config], event]};
}
