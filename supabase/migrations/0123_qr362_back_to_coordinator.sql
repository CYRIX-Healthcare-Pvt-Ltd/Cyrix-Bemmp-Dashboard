-- 0123 (the user, 17 Dec: "change camc to step where he can decide quotation also"): QR-362, a CAMC request sent
-- straight to PR on 16 Dec before 0119, goes back to the Coordinator's check (Send to PR, From stock - ITR, or
-- Create quotation), as QR-296 did.
select qt_move(id, 'reopen', 'coord_initial', 'Back to the Coordinator''s check: CAMC now offers a quotation (0119)')
  from qt_requests where no = 'QR-362' and step = 'coord_pr';
