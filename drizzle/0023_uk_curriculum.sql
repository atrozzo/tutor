-- UK curriculum: Irish exam cycles and levels become Key Stage 3 / GCSE and GCSE tiers.
UPDATE `subjects` SET `cycle` = 'Key Stage 3' WHERE `cycle` = 'Junior Cycle';
--> statement-breakpoint
UPDATE `subjects` SET `cycle` = 'GCSE' WHERE `cycle` = 'Leaving Cert';
--> statement-breakpoint
UPDATE `subjects` SET `level` = 'Not tiered' WHERE `level` IN ('Ordinary', 'Common');
--> statement-breakpoint
UPDATE `users` SET `school_year` = CASE `school_year`
  WHEN '1st Year' THEN 'Year 7'
  WHEN '2nd Year' THEN 'Year 8'
  WHEN '3rd Year' THEN 'Year 9'
  WHEN 'Transition Year' THEN 'Year 10'
  WHEN '5th Year' THEN 'Year 10'
  WHEN '6th Year' THEN 'Year 11'
  ELSE `school_year` END
WHERE `school_year` IS NOT NULL;
