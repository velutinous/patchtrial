'use strict';
// Programmatic API.
const { runVerification } = require('./engine');
const { writeReports, validateEvidence, readEvidenceFile } = require('./evidence');
const { normalizeConfig, parseConfigText } = require('./config');
const { classifyCheck, decideVerdict, compareTests } = require('./classify');
const runners = require('./runners');

module.exports = { runVerification, writeReports, validateEvidence, readEvidenceFile, normalizeConfig, parseConfigText, classifyCheck, decideVerdict, compareTests, registerRunner: runners.register };
