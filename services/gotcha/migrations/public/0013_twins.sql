-- A second send while a text waits looks only at a few texts of its writer and of the same title.
CREATE INDEX IF NOT EXISTS texts_wait_by ON texts (author, n) WHERE hidden = '' AND hold IN ('silent', 'network');
CREATE INDEX IF NOT EXISTS texts_wait_title ON texts (title, n) WHERE hidden = '' AND hold IN ('silent', 'network');
CREATE INDEX IF NOT EXISTS texts_adverts_by ON texts (author, n) WHERE topic = 'market' AND hidden = '';
