"""Test the offline walkthrough and capture its three steps at two viewport widths."""
import os
from datetime import datetime, timedelta
from pathlib import Path
from playwright.sync_api import expect, sync_playwright

base = Path(__file__).resolve().parent
output = Path(os.environ['HELIX_PILOT_OUTPUT'])
output.mkdir(parents=True, exist_ok=True)
with sync_playwright() as playwright:
    browser = playwright.chromium.launch(channel='chrome')
    for device, width, height in [('mobile', 390, 844), ('desktop', 1440, 900)]:
        page = browser.new_page(viewport={'width': width, 'height': height}, timezone_id='Europe/London')
        page.goto((base/'walkthrough.html').as_uri())
        asset = page.locator('#asset')
        def capture(stage):
            assert page.evaluate('document.documentElement.scrollWidth <= innerWidth')
            page.screenshot(path=output/f'{device}-{stage}.png',full_page=True)
        for channel in ['Instagram','Facebook Page']:
            page.get_by_role('button',name=f'Connect sample {channel}').click()
        capture('connect')
        page.get_by_text('Continue to upload').click()
        asset.set_input_files({'name':'studio-update.webp','mimeType':'image/webp','buffer':(base/'studio.webp').read_bytes()})
        page.get_by_label('Caption').fill('Our studio update for the week.')
        capture('upload')
        page.get_by_text('Review schedule').click()
        page.get_by_text('Schedule both in walkthrough').click()
        expect(page.get_by_role('alert')).to_have_text('Choose a time in the future.')
        page.get_by_label('Local date and time').fill((datetime.now()+timedelta(days=2)).strftime('%Y-%m-%dT10:00'))
        capture('schedule')
        page.get_by_text('Schedule both in walkthrough').click()
        expect(page.locator('#results article').filter(has_text='Scheduled · rehearsal')).to_have_count(2)
        capture('calendar')
        page.get_by_text('Advance to scheduled time').click()
        expect(page.locator('#results article').filter(has_text='1 simulated delivery')).to_have_count(2)
        capture('delivery')
        page.get_by_text('Open sample inbox').click()
        expect(page.locator('#messages article')).to_have_count(3)
        capture('inbox')
        page.close()
    browser.close()
