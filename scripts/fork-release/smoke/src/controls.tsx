// The six controls the smoke test drives with the keyboard: switch, dialog, field, toast, select and menu.
import { Dialog } from '@ark-ui/solid/dialog';
import { Field } from '@ark-ui/solid/field';
import { Menu } from '@ark-ui/solid/menu';
import { Select, createListCollection } from '@ark-ui/solid/select';
import { Switch } from '@ark-ui/solid/switch';
import { Toast, Toaster, createToaster } from '@ark-ui/solid/toast';
import { For, Portal } from '@solidjs/web';
import { createSignal, onSettled } from 'solid-js';

const priorities = createListCollection({
  items: [
    { label: 'Low', value: 'low' },
    { label: 'Medium', value: 'medium' },
    { label: 'High', value: 'high' },
  ],
});
const toaster = createToaster({ placement: 'bottom-end', overlap: false, gap: 16 });

export default function Controls() {
  onSettled(() => document.documentElement.setAttribute('data-hydrated', 'true'));
  const [email, setEmail] = createSignal('');
  const [touched, setTouched] = createSignal(false);
  const invalid = () => touched() && !/^[^@\s]+@[^@\s]+\.[^@\s]+$/.test(email());
  const [priority, setPriority] = createSignal('');
  const [action, setAction] = createSignal('');
  return (
    <section>
      <Switch.Root class='switch-root' name='notifications' data-testid='switch-root'>
        <Switch.Control class='switch-control'>
          <Switch.Thumb class='switch-thumb' />
        </Switch.Control>
        <Switch.Label class='switch-label'>Email notifications</Switch.Label>
        <Switch.HiddenInput />
      </Switch.Root>

      <Dialog.Root>
        <Dialog.Trigger class='button'>Open details</Dialog.Trigger>
        <Portal>
          <Dialog.Backdrop class='dialog-backdrop' />
          <Dialog.Positioner class='dialog-positioner'>
            <Dialog.Content class='dialog-content'>
              <Dialog.Title class='dialog-title'>Details</Dialog.Title>
              <label>
                Note <input class='input' name='note' />
              </label>
              <Dialog.CloseTrigger class='button'>Close</Dialog.CloseTrigger>
            </Dialog.Content>
          </Dialog.Positioner>
        </Portal>
      </Dialog.Root>

      <Field.Root class='field-root' invalid={invalid()}>
        <Field.Label class='field-label'>Email</Field.Label>
        <Field.Input
          class='input'
          name='email'
          value={email()}
          onInput={(event) => setEmail(event.currentTarget.value)}
          onBlur={() => setTouched(true)}
        />
        <Field.ErrorText class='field-error-text'>Enter a valid email address.</Field.ErrorText>
      </Field.Root>

      <button
        type='button'
        class='button'
        onClick={() => toaster.create({ title: 'Draft saved', type: 'info', duration: 60_000 })}
      >
        Save draft
      </button>
      <Portal>
        <Toaster toaster={toaster}>
          {(item) => (
            <Toast.Root class='toast-root'>
              <Toast.Title class='toast-title'>{item().title}</Toast.Title>
              <Toast.CloseTrigger class='toast-close-trigger'>Dismiss</Toast.CloseTrigger>
            </Toast.Root>
          )}
        </Toaster>
      </Portal>

      <Select.Root
        class='select-root'
        collection={priorities}
        onValueChange={(details) => setPriority(details.value[0] ?? '')}
      >
        <Select.Label class='select-label'>Priority</Select.Label>
        <Select.Control class='select-control'>
          <Select.Trigger class='select-trigger' data-testid='select-trigger'>
            <Select.ValueText placeholder='Choose' />
          </Select.Trigger>
        </Select.Control>
        <Select.Positioner class='select-positioner'>
          <Select.Content class='select-content'>
            <Select.List>
              <For each={priorities.items} keyed={false}>
                {(item) => (
                  <Select.Item class='select-item' item={item()}>
                    <Select.ItemText>{item().label}</Select.ItemText>
                  </Select.Item>
                )}
              </For>
            </Select.List>
          </Select.Content>
        </Select.Positioner>
        <Select.HiddenSelect />
      </Select.Root>
      <output data-testid='priority'>{priority()}</output>

      <Menu.Root onSelect={(details) => setAction(details.value)}>
        <Menu.Trigger class='button'>Actions</Menu.Trigger>
        <Menu.Positioner class='menu-positioner'>
          <Menu.Content class='menu-content'>
            <Menu.List>
              <Menu.Item class='menu-item' value='edit'>Edit</Menu.Item>
              <Menu.Item class='menu-item' value='duplicate'>Duplicate</Menu.Item>
              <Menu.Item class='menu-item' value='archive'>Archive</Menu.Item>
            </Menu.List>
          </Menu.Content>
        </Menu.Positioner>
      </Menu.Root>
      <output data-testid='action'>{action()}</output>
    </section>
  );
}
