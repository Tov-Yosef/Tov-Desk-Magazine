<?php
/**
 * Migration 001: Initialize recurring advertisers option.
 */

return function (array $manifest): void {
    if (get_option('tovdesk_mag_advertisers') === false) {
        add_option('tovdesk_mag_advertisers', [], '', false);
    }
};
