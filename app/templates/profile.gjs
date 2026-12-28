import ContributionsTimeline from '#components/contributions-timeline';

<template>
  {{#if @controller.mapUi.isSidebarVisible}}
    <ContributionsTimeline
      @profile={{@controller.profile}}
      @items={{@controller.items}}
      @isLoading={{@controller.loadContributionsTask.isRunning}}
      @scrollTop={{@controller.scrollTop}}
      @onSelect={{@controller.selectContribution}}
      @onBack={{if @controller.model.fromActivity @controller.backToActivity}}
      @onClose={{@controller.close}}
    />
  {{/if}}
</template>
