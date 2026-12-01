-- Migration: 0010_add_vocab_english_definition.sql
-- Store contextual English-English definition alongside Vietnamese meaning and POS

ALTER TABLE saved_vocabulary ADD COLUMN english_definition TEXT;
