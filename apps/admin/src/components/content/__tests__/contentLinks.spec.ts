/**
 * Linki i podglądy treści: walidacja http(s), escapowanie tekstu i placeholder.
 */
import { mount } from '@vue/test-utils'
import { Quasar } from 'quasar'
import { describe, expect, it } from 'vitest'
import LinkifiedText from '../LinkifiedText.vue'
import RichLink from '../RichLink.vue'
import ImagePreview from '../ImagePreview.vue'

const mountOptions = { global: { plugins: [Quasar] } }

describe('LinkifiedText', () => {
  it('zamienia adres http(s) w link i escapuje resztę tekstu', () => {
    const wrapper = mount(LinkifiedText, {
      ...mountOptions,
      props: { text: '<b>Uwaga</b> https://example.com/a' },
    })

    expect(wrapper.find('b').exists()).toBe(false)
    expect(wrapper.text()).toContain('<b>Uwaga</b>')
    const link = wrapper.find('a')
    expect(link.attributes('href')).toBe('https://example.com/a')
    expect(link.attributes('rel')).toBe('noopener noreferrer')
    expect(link.attributes('target')).toBe('_blank')
  })

  it('nie linkuje adresów innych niż http(s)', () => {
    const wrapper = mount(LinkifiedText, {
      ...mountOptions,
      props: { text: 'napisz na mailto:jan@example.com' },
    })

    expect(wrapper.find('a').exists()).toBe(false)
    expect(wrapper.text()).toContain('mailto:jan@example.com')
  })
})

describe('RichLink', () => {
  it('renderuje kartę z domeną i tytułem dla poprawnego adresu', () => {
    const wrapper = mount(RichLink, {
      ...mountOptions,
      props: { url: 'https://www.example.com/artykul', title: 'Artykuł' },
    })

    const link = wrapper.find('a')
    expect(link.attributes('href')).toBe('https://www.example.com/artykul')
    expect(link.attributes('rel')).toBe('noopener noreferrer')
    expect(wrapper.text()).toContain('Artykuł')
    expect(wrapper.text()).toContain('example.com')
  })

  it('nie renderuje nic dla adresu innego niż http(s)', () => {
    const wrapper = mount(RichLink, {
      ...mountOptions,
      props: { url: 'javascript:alert(1)' },
    })

    expect(wrapper.find('a').exists()).toBe(false)
  })
})

describe('ImagePreview', () => {
  it('bez adresu pokazuje placeholder zamiast zepsutego obrazka', () => {
    const wrapper = mount(ImagePreview, mountOptions)

    expect(wrapper.find('img').exists()).toBe(false)
    expect(wrapper.text()).toContain('Brak zdjęcia')
    expect(wrapper.find('[role="img"]').exists()).toBe(true)
  })

  it('dla poprawnego adresu renderuje przycisk z etykietą dostępności', () => {
    const wrapper = mount(ImagePreview, {
      ...mountOptions,
      props: { src: 'https://example.com/zdjecie.jpg', alt: 'Kościół' },
    })

    const button = wrapper.find('button')
    expect(button.exists()).toBe(true)
    expect(button.attributes('aria-label')).toBe('Powiększ zdjęcie: Kościół')
  })
})
