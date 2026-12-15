-- The grower's and the transporter's arrangement message: one text, without
-- its last line.
--
-- Client via James, 2026-12-15: "They want the same message for grower and
-- drive[r] with the bottom lines removed", with this example:
--
--   היי,
--
--   להלן הסידור של לוי לתאריך  12.12.26.
--
--   פרש מרקט
--   1 שרי וויטני      לוי
--   פרי וירק טמרה
--   1 שרי ליקופן      לוי
--
-- Until now (0102, Bubble's texts) the two messages ended differently:
--   - close_arrangement_grower (to the grower) ended with a blank line and
--     "הודעה זו נשלחה גם למוביל";
--   - close_arrangement_grower_transporter (to the grower's transporter)
--     ended with a blank line and "המשטחים יהיו מוכנים לאיסוף ב %PICKUP_TIME%".
-- Both now stop after the list of what was arranged. Everything above that
-- is unchanged: %COMPANY% is the grower's name in both (the transporter's
-- payload carries it as companyName, 0081), and both list the same arranged
-- lines, grouped by customer.
--
-- Who receives them is unchanged: the grower, and the grower's transporter if
-- it has one (0081, 0107). compose_outbox_message (0107) still strips
-- "הודעה זו נשלחה גם למוביל" from a grower without a transporter; with that
-- line gone from the text there is nothing for it to strip, so it changes
-- nothing, and it is left as it is.
--
-- Rollout: run on dev by hand first; on live it runs on merge. Text only: a
-- message already queued but not yet sent takes the new text, because the
-- text is filled in when the message is sent. Safe to run again.

update public.notification_templates
set content = E'היי, %NL%\nלהלן הסידור של %COMPANY% לתאריך %CURRENT_OPEN_BUSINESS_DAY%. %NL%\n%ORDER_DETAILS%',
    updated_at = now()
where template_key in ('close_arrangement_grower', 'close_arrangement_grower_transporter');
