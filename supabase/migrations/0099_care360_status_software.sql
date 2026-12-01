-- =====================================================================
-- BEMMP · 0099 · Care 360 ticket tracker: Software as a Ticket Status
--
-- The user, 1 Dec: the team's Pending Call - Master has "Software" under Pending From, a value the tracker did not
-- have (0095 added the others).
-- =====================================================================

alter table meeting_note drop constraint if exists meeting_note_ticket_status_check;
alter table meeting_note add constraint meeting_note_ticket_status_check
  check (ticket_status in ('Completed', 'Customer', 'Cyrix', 'Purchase', 'Revive Lab', 'Under Observation',
                           'RBER', 'OEM', 'Warranty', 'In Transit', 'Local Purchase / Service', 'Software'));
