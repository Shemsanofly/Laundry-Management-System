import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { render, screen, within } from '@testing-library/react';
import { MemoryRouter, Route, Routes, useLocation } from 'react-router';
import i18n from '@/i18n';
import { AuthProvider } from '@/features/auth/auth-context';
import type * as ApiModule from '@/lib/api';
import { newTicketPreset, SupportPage } from './support-page';

vi.mock('@/lib/api', async (importOriginal) => {
  const actual = await importOriginal<typeof ApiModule>();
  return {
    ...actual,
    api: vi.fn().mockResolvedValue({
      data: [],
      meta: { page: 1, pageSize: 25, total: 0, totalPages: 1 },
    }),
  };
});

describe('newTicketPreset', () => {
  it('reads the category to preselect from ?new=', () => {
    expect(newTicketPreset(new URLSearchParams('new=billing'))).toBe('BILLING');
    expect(newTicketPreset(new URLSearchParams('new=feature-request'))).toBe('FEATURE_REQUEST');
    expect(newTicketPreset(new URLSearchParams('new=1'))).toBeUndefined();
    expect(newTicketPreset(new URLSearchParams(''))).toBeNull();
  });
});

function Search() {
  return <output data-testid="search">{useLocation().search}</output>;
}

describe('SupportPage', () => {
  beforeAll(async () => {
    await i18n.changeLanguage('en');
  });

  it('opens the new-request form with the Billing category for ?new=billing', async () => {
    render(
      <QueryClientProvider client={new QueryClient()}>
        <AuthProvider>
          <MemoryRouter initialEntries={['/support?new=billing']}>
            <Routes>
              <Route
                path="/support"
                element={
                  <>
                    <SupportPage />
                    <Search />
                  </>
                }
              />
            </Routes>
          </MemoryRouter>
        </AuthProvider>
      </QueryClientProvider>,
    );
    const dialog = await screen.findByRole('dialog', { name: 'Contact LinenFlow support' });
    expect(within(dialog).getByRole('combobox', { name: 'Category' })).toHaveTextContent('Billing');
    // The form opens once: the parameter is removed from the address.
    expect(screen.getByTestId('search')).toHaveTextContent('');
  });
});
