-- Clear misleading prefilled demo WhatsApp sender number if still set to the old example value
UPDATE "BusinessSettings"
SET "whatsappBusinessNumber" = ''
WHERE "whatsappBusinessNumber" = '+91 89037 58175';
