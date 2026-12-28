<?php
/**
 * Migration 001: Initialize default options for Tov-Desk Magazine.
 */

return function (array $manifest): void {
    if (get_option('tovdesk_mag_schema_initialized') === false) {
        add_option('tovdesk_mag_schema_initialized', gmdate('c'), '', false);
    }
    if (function_exists('tovdesk_mag_register_taxonomy_and_meta')) {
        tovdesk_mag_register_taxonomy_and_meta();
    }
};
