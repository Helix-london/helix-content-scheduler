"""Exercise the complete customer preview on mobile and desktop."""
import os
from tempfile import TemporaryDirectory
from datetime import datetime, timedelta
from pathlib import Path
from playwright.sync_api import sync_playwright, expect

base = Path(__file__).resolve().parent
temporary = TemporaryDirectory() if not os.environ.get('HELIX_PILOT_OUTPUT') else None
output = Path(temporary.name if temporary else os.environ['HELIX_PILOT_OUTPUT'])
output.mkdir(exist_ok=True, parents=True)
with sync_playwright() as pw:
    browser = pw.chromium.launch(channel='chrome')
    for device, width, height in [('mobile',390,844),('desktop',1440,900)]:
        page = browser.new_page(viewport={'width':width,'height':height}, timezone_id='Europe/London')
        page.goto((base/'walkthrough.html').as_uri())
        def click(name):
            page.get_by_role('button',name=name,exact=True).click()
        def capture(name):
            assert page.evaluate('document.documentElement.scrollWidth <= innerWidth')
            page.screenshot(path=output/f'{device}-{name}.png',full_page=True)
        click('Channels')
        click('Connect Instagram')
        click('Connect Facebook')
        capture('connect')
        click('Continue to post')
        page.get_by_label('Photo or video').set_input_files(base/'studio.webp')
        page.get_by_label('Caption').fill('Behind the scenes at the studio.')
        date=(datetime.now()+timedelta(days=2)).strftime('%Y-%m-%dT10:30')
        page.get_by_label('Date and time').fill(date)
        capture('compose')
        click('Schedule post')
        expect(page.locator('#queue')).to_contain_text('Instagram · Facebook')
        capture('schedule')
        click('New post')
        page.get_by_label('Photo or video').set_input_files(base/'studio.webp')
        page.get_by_label('Caption').fill('A preview for Instagram.')
        page.get_by_label('Facebook',exact=True).uncheck()
        page.get_by_label('Date and time').fill(date.replace('10:30','09:00'))
        click('Schedule post')
        expect(page.locator('#queue strong').first).to_have_text('A preview for Instagram.')
        expect(page.locator('#queue .tags').first).to_have_text('Instagram')
        click('Inbox')
        capture('inbox')
        page.get_by_label('Channel',exact=True).select_option('Email')
        expect(page.locator('#threads button')).to_have_count(1)
        expect(page.locator('#detail')).to_contain_text('Alex Morgan')
        click('Channels')
        click('Disconnect Facebook')
        click('Continue to post')
        expect(page.get_by_label('Facebook',exact=True)).to_have_count(0)
        page.close()
        print(f'{device}: connect, single/multiple channels, upload, chronological schedule and filtered inbox passed')
    browser.close()
